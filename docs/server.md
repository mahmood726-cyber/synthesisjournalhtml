# Running a journal on a server

Written 2026-11-27. The install is tested on a fresh Ubuntu machine on GitHub
with a certificate made on that machine. **It has not been run on a DigitalOcean
server or with a real domain, and no one independent has reviewed its security.**
Try it with invented people first.

## What you need

- A 64-bit Ubuntu or Debian server (for example a DigitalOcean droplet, 2 GB of
  memory suggested). Use one that does nothing else with web ports 80 and 443.
- A domain name, with its DNS "A" record pointing at the server's address.
- Ports 80 and 443 open (and 22 for yourself).

## Install

Copy `plainjournal-linux.tar.gz` to the server, then:

```
tar -xzf plainjournal-linux.tar.gz
cd plainjournal
sudo bash install.sh --domain journal.example.org --email you@example.org
```

It installs everything from that folder (nothing is downloaded), starts the
journal, obtains the HTTPS certificate and prints a **set-up code**. Open your
address, enter the code, name the journal and make your account.

The public articles are plain web pages at `https://your-domain/journal/`.

## Looking after it

```
sudo plainjournal status
sudo plainjournal logs
sudo plainjournal backup
sudo plainjournal restore /var/lib/plainjournal/backups/NAME
sudo plainjournal reset-password person@example.org
sudo plainjournal mail-test you@example.org
sudo plainjournal setup-code
```

`backup`, `restore` and `reset-password` stop the journal for a moment.

- The program is in `/opt/plainjournal`, the data in `/var/lib/plainjournal`.
- A backup is made daily; the newest 14 are kept **on the same disk**. Copy them
  elsewhere (for example with your provider's server backups, or `scp`).
- For e-mail, edit `/var/lib/plainjournal/settings.json` (see `docs/install.txt`
  for the form), then `sudo plainjournal restart`.

## Update

Unpack the newer file and run its installer; the address is remembered:

```
sudo bash install.sh
```

It backs up first. If something goes wrong, the previous program is in
`/opt/plainjournal.old`; run its `install.sh`, then restore the backup.

## Moving from your own computer

On the computer, run `plainjournal backup`. Copy that backup folder to the
server, give it to the journal's user, and restore it:

```
sudo cp -r the-backup /var/lib/plainjournal/moved
sudo chown -R plainjournal:plainjournal /var/lib/plainjournal/moved
sudo plainjournal restore /var/lib/plainjournal/moved
```

## Limits

- One journal per server; the database does one thing at a time, so it suits a
  small or mid-sized journal. This has not been load tested.
- No second sign-in factor. No automatic copy of backups to another machine.
- Operating system updates are yours to apply.
