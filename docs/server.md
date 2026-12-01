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
sudo plainjournal pmc-tools
```

`backup`, `restore` and `reset-password` stop the journal for a moment.

- The program is in `/opt/plainjournal`, the data in `/var/lib/plainjournal`.
- A backup is made daily; the newest 14 are kept **on the same disk**. Copy them
  elsewhere (for example with your provider's server backups, or `scp`).
- For e-mail, edit `/var/lib/plainjournal/settings.json` (see `docs/install.txt`
  for the form), then `sudo plainjournal restart`. To send DOI deposits, add the
  Crossref account to the same file (`docs/crossref.md`).

## Checking articles for PubMed Central

On **Indexing files**, a manager or editor can run the NLM Style Checker and the
JATS 1.3 definition over the XML of every published article, correction and
retraction at once. The programs run on the server and nothing is sent anywhere.
Once, beforehand:

```
sudo apt-get install xsltproc libxml2-utils unzip
sudo plainjournal pmc-tools
```

The second command fetches two files from NLM (the Style Checker and the JATS
definition) into the data folder, and refuses anything but the exact files this
version of the program names. When NLM issues a newer checker, a newer program
is needed. The same check is at `POST /api/pmc/check` for an API key.

A pass covers the XML only. Figures, PDFs and packages are not looked at, and
PubMed Central also uses its Article Previewer and judges the science.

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
- With the automatic steps on (`docs/automation.md`), choosing reviewers for one
  manuscript took about 0.3 seconds with an invented list of 500 reviewers and
  1,000 manuscripts, on the computer used to write this; other requests wait that
  long.
- No second sign-in factor. No automatic copy of backups to another machine.
- Wrong passwords are limited, per 15 minutes, to 8 for one account from one
  address (an IPv6 /64 counts as one) and 100 from one address. When many
  addresses try one account, each gets 3, and after 300 only addresses that have
  signed in to it since the journal last started, or a link, get in.
- With e-mail, each hour: 30 links to addresses the journal does not know, 100
  new passwords or repeated invitations, 100 invitations from each manager, 5 to
  any one address, and 20 link requests from one address. Past the first two
  totals the page answers as usual but nothing is sent; the log says so.
- A visitor's request may be 16 KB. One person can upload 4 files at a time; the
  journal takes 40 at a time.
- A backup is not made, and the log says why, if the disk lacks room for a full
  copy of the data.
- Operating system updates are yours to apply.
