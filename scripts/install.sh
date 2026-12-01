#!/usr/bin/env bash
# Installs or updates plainjournal on a Linux server with systemd.
#   sudo bash install.sh --domain journal.example.org [--email you@example.org]
# Everything it needs is in this folder. Run it again from a newer folder to update.
set -euo pipefail

PROGRAM=/opt/plainjournal
DATA=/var/lib/plainjournal
CERTS=/var/lib/plainjournal-https
CONFIG=/etc/plainjournal
PORT=8321
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

stop() { echo "plainjournal install: $*" >&2; exit 1; }

domain="" email="" local_certificate=""
while [ $# -gt 0 ]; do
	case "$1" in
		--domain) domain="${2:-}"; shift 2 ;;
		--email) email="${2:-}"; shift 2 ;;
		# A certificate made on this machine: for trying the install without a real domain
		--local-certificate) local_certificate=yes; shift ;;
		*) stop "not understood: $1" ;;
	esac
done

[ "$(id -u)" -eq 0 ] || stop "run it with sudo"
[ "$(uname -s)" = Linux ] && [ "$(uname -m)" = x86_64 ] || stop "this package is for 64-bit Intel or AMD Linux"
command -v systemctl >/dev/null || stop "this server has no systemd"
# An update keeps the address given before
if [ -z "$domain" ] && [ -f "$CONFIG/domain" ]; then domain="$(cat "$CONFIG/domain")"; fi
# The whole value must fit, not just one line of it
domain_form='^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$'
email_form='^[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+$'
[[ "$domain" =~ $domain_form ]] \
	|| stop "give the journal's domain name, in small letters: --domain journal.example.org"
[ -z "$email" ] || [[ "$email" =~ $email_form ]] || stop "check the e-mail address"
for part in node caddy server/main.mjs app db; do
	[ -e "$HERE/$part" ] || stop "run the script from the unpacked folder ($part is missing)"
done
if ! systemctl is-active --quiet plainjournal-https 2>/dev/null && command -v ss >/dev/null; then
	for p in 80 443; do
		[ -z "$(ss -Hltn "sport = :$p")" ] || stop "something else is using port $p; stop it first"
	done
fi

id plainjournal >/dev/null 2>&1 \
	|| useradd --system --home-dir "$DATA" --no-create-home --shell /usr/sbin/nologin plainjournal
id plainjournal-https >/dev/null 2>&1 \
	|| useradd --system --home-dir "$CERTS" --no-create-home --shell /usr/sbin/nologin plainjournal-https
install -d -m 700 -o plainjournal -g plainjournal "$DATA"
install -d -m 700 -o plainjournal-https -g plainjournal-https "$CERTS"
install -d -m 755 "$CONFIG"

as_journal() { runuser -u plainjournal -- "$PROGRAM/node" "$PROGRAM/server/main.mjs" "$@" --data "$DATA"; }

# The journal's own folder is under the control of the journal's user, so what is
# in it is read and written as that user, never as root: a link left there cannot
# then reach other files. Checks the settings and prints the port; given a domain,
# also writes the address, leaving mail settings as they were.
SETTINGS_SCRIPT='
const fs = require("fs");
const [file, domain, usual] = process.argv.slice(1);
const fail = (why) => { console.error("plainjournal install: " + why); process.exit(1); };
let found;
try { found = fs.lstatSync(file); } catch (e) { if (e.code !== "ENOENT") throw e; }
if (found && !found.isFile()) fail("settings.json is not an ordinary file");
const settings = found ? JSON.parse(fs.readFileSync(file, "utf8"))
	: {port: Number(usual), address: "", mail: null};
const port = settings.port ?? Number(usual);
if (!Number.isInteger(port) || port < 1 || port > 65535) fail("the port in settings.json must be a number from 1 to 65535");
if (domain) {
	settings.address = "https://" + domain + "/";
	fs.writeFileSync(file, JSON.stringify(settings, null, "\t") + "\n", {mode: 0o600});
	fs.chmodSync(file, 0o600);
}
console.log(port);
'
settings() { (cd / && runuser -u plainjournal -- "$PROGRAM/node" -e "$SETTINGS_SCRIPT" "$DATA/settings.json" "$1" "$PORT"); }

updating=""
if [ -x "$PROGRAM/node" ]; then
	updating=yes
	# Bad settings are reported while the journal is still running
	settings "" >/dev/null
	echo "Stopping the journal and making a backup…"
	systemctl stop plainjournal 2>/dev/null || true
	if [ -d "$DATA/db" ] && ! as_journal backup; then
		if [ ! -e "$PROGRAM/.unproven" ]; then
			systemctl start plainjournal || true
			stop "the backup failed, so nothing was changed"
		fi
		# Going back from a version that never started must not depend on it
		echo "No backup could be made by the installed version, which never started. Going on." >&2
	fi
fi

# The new program is put beside the old one, then swapped in. The copy kept for
# going back is replaced only by a version that has started successfully.
if [ ! "$HERE" -ef "$PROGRAM" ]; then
	rm -rf "$PROGRAM.new"
	cp -R "$HERE" "$PROGRAM.new"
	chown -R root:root "$PROGRAM.new"
	chmod -R u=rwX,go=rX "$PROGRAM.new"
	chmod 755 "$PROGRAM.new/node" "$PROGRAM.new/caddy"
	touch "$PROGRAM.new/.unproven"
	if [ -e "$PROGRAM/.unproven" ] && [ -d "$PROGRAM.old" ]; then
		rm -rf "$PROGRAM"
	elif [ -d "$PROGRAM" ]; then
		rm -rf "$PROGRAM.old"
		mv "$PROGRAM" "$PROGRAM.old"
	fi
	mv "$PROGRAM.new" "$PROGRAM"
fi

echo "$domain" > "$CONFIG/domain"
port="$(settings "$domain")"

{
	echo '{'
	echo '	admin off'
	[ -z "$email" ] || echo "	email $email"
	[ -z "$local_certificate" ] || echo '	skip_install_trust'
	echo '}'
	echo "$domain {"
	[ -z "$local_certificate" ] || echo '	tls internal'
	echo '	encode gzip'
	echo '	header Strict-Transport-Security "max-age=31536000"'
	echo '	request_body {'
	echo '		max_size 21MB'
	echo '	}'
	echo "	reverse_proxy 127.0.0.1:$port"
	echo '}'
} > "$CONFIG/Caddyfile"

cat > /etc/systemd/system/plainjournal.service <<END
[Unit]
Description=plainjournal
After=network.target

[Service]
User=plainjournal
ExecStart=$PROGRAM/node $PROGRAM/server/main.mjs start --data $DATA
Restart=on-failure
RestartSec=5
TimeoutStopSec=60
UMask=0077
NoNewPrivileges=yes
ProtectSystem=strict
ReadWritePaths=$DATA
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictSUIDSGID=yes
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK

[Install]
WantedBy=multi-user.target
END

cat > /etc/systemd/system/plainjournal-https.service <<END
[Unit]
Description=HTTPS for plainjournal
After=network-online.target
Wants=network-online.target

[Service]
User=plainjournal-https
Environment=XDG_DATA_HOME=$CERTS XDG_CONFIG_HOME=$CERTS
ExecStart=$PROGRAM/caddy run --config $CONFIG/Caddyfile --adapter caddyfile
Restart=on-failure
RestartSec=5
AmbientCapabilities=CAP_NET_BIND_SERVICE
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
NoNewPrivileges=yes
ProtectSystem=strict
ReadWritePaths=$CERTS
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes

[Install]
WantedBy=multi-user.target
END

# The command for looking after the journal
cat > /usr/local/bin/plainjournal <<END
#!/usr/bin/env bash
set -euo pipefail
[ "\$(id -u)" -eq 0 ] || { echo "run it with sudo" >&2; exit 1; }
run() { runuser -u plainjournal -- $PROGRAM/node $PROGRAM/server/main.mjs "\$@" --data $DATA; }
case "\${1:-}" in
	backup|restore|reset-password)
		# These need the journal stopped; it is started again whatever happens
		systemctl stop plainjournal
		trap 'systemctl start plainjournal' EXIT
		run "\$@" ;;
	mail-test|pmc-tools) run "\$@" ;;
	setup-code) runuser -u plainjournal -- cat $DATA/setup-code 2>/dev/null || echo "The journal is already set up." ;;
	restart|stop|start) systemctl "\$1" plainjournal ;;
	status) systemctl status plainjournal plainjournal-https --no-pager ;;
	logs) journalctl -u plainjournal -u plainjournal-https -n 100 --no-pager ;;
	*) echo "plainjournal backup | restore <folder> | reset-password <address> | mail-test <address>
             pmc-tools | setup-code | start | stop | restart | status | logs"; exit 1 ;;
esac
END
chmod 755 /usr/local/bin/plainjournal

systemctl daemon-reload
systemctl enable --quiet plainjournal plainjournal-https
systemctl restart plainjournal

echo "Starting the journal…"
ready=""
for _ in $(seq 1 90); do
	if "$PROGRAM/node" -e 'require("http").get({host:"127.0.0.1",port:+process.argv[1],path:"/api/site",headers:{host:process.argv[2]}},r=>process.exit(r.statusCode===200?0:1)).on("error",()=>process.exit(1))' "$port" "$domain"; then
		ready=yes; break
	fi
	sleep 1
done
[ -n "$ready" ] || { journalctl -u plainjournal -n 40 --no-pager >&2; stop "the journal did not start; see above"; }
rm -f "$PROGRAM/.unproven"
systemctl restart plainjournal-https
sleep 2
systemctl is-active --quiet plainjournal-https \
	|| { journalctl -u plainjournal-https -n 40 --no-pager >&2; stop "HTTPS did not start; see above"; }

echo
echo "plainjournal is ${updating:+updated and }running at https://$domain/"
if [ -f "$DATA/setup-code" ]; then
	echo "Open that address and enter this set-up code: $(runuser -u plainjournal -- cat "$DATA/setup-code")"
fi
echo
echo "The domain's DNS record must point at this server, and ports 80 and 443 must be open,"
echo "for the HTTPS certificate to be issued. Check with: sudo plainjournal logs"
echo "Backups are made daily in $DATA/backups. Copy them to another machine."
