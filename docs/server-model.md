# Screening on the server, with a model beside it

Written 29 November 2026. **Nothing here is bundled, and none of it has been
tried here**: no llama.cpp, Ollama or model has been run with this program. The
tests use a stand-in that only speaks the same interface. No accuracy has been
measured for the rules or for any model. The installer downloads nothing and has
not been changed.

The journal asks the engine to read manuscripts only where a manager has switched
the automatic steps on (`docs/automation.md`). The engine always runs with the
server; without a `screening` setting it runs the rules alone, and then nothing
passes by itself. To try it on real papers without sending anything to anyone, use
the command line (below).

## What runs where

| Part | Where |
|---|---|
| Rules (`app/screen/`) | The journal's server, in a separate thread |
| The model | A program of its own on the same machine, reached on 127.0.0.1 only |
| Unfinished work and results | The journal's database |

## The model

One choice, both from their publishers. Check each licence and file yourself.

- **llama.cpp** (MIT licence), whose `llama-server` offers the common
  `/v1/chat/completions` interface: https://github.com/ggml-org/llama.cpp
- **Qwen3-4B**, the `Q4_K_M` GGUF file from the official Qwen repository
  (Apache 2.0 licence, 2.50 GB): https://huggingface.co/Qwen/Qwen3-4B-GGUF

Get both yourself, build or unpack llama.cpp as its own instructions say, and
note the file's published checksum and compare it.

### Memory and disk

- Disk: 2.50 GB for the model, and the room llama.cpp takes.
- Memory: the model file has to be held in memory, together with working memory
  that grows with the context size. **The total has not been measured.**
  `llama-server` prints the sizes it takes when it starts; read them. The 2 GB
  server suggested in `docs/server.md` is smaller than the model file alone.
- Speed: not measured. The engine is made for a slow machine: nobody waits for
  it.

### As a service

An example for a systemd server, with the program in `/opt/llama.cpp` and the
model in `/var/lib/plainjournal-model`. Option names change between versions of
llama.cpp: check `llama-server --help` for yours.

```
sudo useradd --system --no-create-home --shell /usr/sbin/nologin plainjournal-model
sudo install -d -m 755 /var/lib/plainjournal-model
sudo install -m 644 Qwen3-4B-Q4_K_M.gguf /var/lib/plainjournal-model/
```

`/etc/systemd/system/plainjournal-model.service`:

```
[Unit]
Description=Language model for plainjournal screening
After=network.target

[Service]
User=plainjournal-model
ExecStart=/opt/llama.cpp/llama-server --model /var/lib/plainjournal-model/Qwen3-4B-Q4_K_M.gguf --host 127.0.0.1 --port 8080 --ctx-size 8192 --parallel 1 --jinja --reasoning-budget 0 --timeout 3600
Restart=on-failure
RestartSec=10
Nice=10
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
# The model may talk to this machine and to nothing else
IPAddressDeny=any
IPAddressAllow=localhost

[Install]
WantedBy=multi-user.target
```

```
sudo systemctl daemon-reload
sudo systemctl enable --now plainjournal-model
sudo journalctl -u plainjournal-model -n 50
```

- `--host 127.0.0.1` keeps it off the network. Do not open its port.
- `--ctx-size` must hold the longest question (about 6,000 characters of
  manuscript by default, plus instructions) and its answer (up to 1,500 tokens).
- `--reasoning-budget 0` is meant to stop Qwen3 "thinking" before it answers.
- `--timeout` is the server's own limit; keep it longer than `timeoutMinutes`
  below, or the server will cut off slow answers.

**Ollama** offers the same interface (usually
`http://127.0.0.1:11434/v1`). Set its context length large enough: see its
documentation.

**A server that silently cuts a long question short cannot be detected here.**
The passage would count as read although only part of it was. Check in the
server's log that long questions are accepted whole, or lower `passageChars`.

## Settings

In `settings.json` in the data folder (`/var/lib/plainjournal/settings.json` on a
server), then restart the journal:

```
{
  "port": 8321,
  "address": "https://journal.example.org/",
  "mail": null,
  "screening": {
    "retractionWatch": "retraction_watch.csv",
    "model": {"url": "http://127.0.0.1:8080/v1", "model": "qwen3-4b"}
  }
}
```

A setting that is misspelt or out of range stops the journal from starting.

| Under `screening` | Default | Meaning |
|---|---|---|
| `retractionWatch` | none | Path of the CSV file; a bare name is looked for in the data folder |
| `modelMayReturn` | false | For the command line. For the journal's submissions its own switch decides instead |
| `modelAdvice` | true | For the command line: points change no outcome. False, with `modelMayReturn` false, makes any point hold. Setting `modelMayReturn` turns it off |
| `passWithoutModel` | false | Whether anything may pass where **no model is set up** |
| `passWithoutRetractionFile` | false | Whether anything may pass where no file is named |
| `minimumWords` | 200 | Fewer words of text than this never pass |
| `rulesMinutes` | 15 | Longest the rules may take for one manuscript |

| Under `screening.model` | Default | Meaning |
|---|---|---|
| `url`, `model` | needed | Where the server is, and what it calls the model |
| `timeoutMinutes` | 30 | Longest wait for one passage (up to 1440) |
| `attempts` | 2 | Tries for a passage whose answer cannot be used |
| `giveUpAfterHours` | 72 | How long to wait for a model that cannot be reached |
| `passageChars` | 6000 | Characters of manuscript in one question |
| `maxPassages` | 60 | A longer manuscript does not pass |
| `maxAnswerTokens` | 1500 | Length limit of one answer |
| `structuredOutput` | true | Ask the server to hold answers to a shape (they are checked either way) |
| `allowOtherMachine` | false | Allow an address that is not this machine |

**`allowOtherMachine` sends the text of manuscripts to another computer.** The
journal then warns at every start. Use https, and tell authors.

### The Retraction Watch file

Crossref publishes it (https://gitlab.com/crossref/retraction-watch-data).
Nothing fetches it for you. It must be readable by the journal's user. To
replace it, copy the new one beside it and move it into place
(`mv new.csv retraction_watch.csv`). It is read again when it changes. If the new
file cannot be read, the old copy in memory still raises matches, and nothing
passes until the file is put right.

## How the work is done

- Asking for screening writes a job and returns at once. No request waits for the
  rules or the model.
- There are two queues, each doing one thing at a time. One runs the rules. The
  other asks the model one passage at a time, one manuscript after another,
  oldest first. A long manuscript delays the model's reading of those behind it,
  not their rules and not the website.
- Rules that fail or overrun leave the job recorded as failed, for an editor. It
  is not tried again unless asked.
- Until a job is done it is **still being read**: never a pass, and authors are
  told only that. Editors see the rules' findings once the report arrives, or at
  once where the journal sends rule problems back without waiting.
- Each answer is written down before the next question. After a restart no
  finished passage is read again, unless its text, the instructions or the
  model's name has changed.
- A model that cannot be reached (not running, loading, answering 429 or 503, or
  set up wrongly) is asked again after 30 seconds, then less often, up to every
  15 minutes. After `giveUpAfterHours` the manuscript goes to an editor.
- An answer that is late, broken, cut off or not in the form asked for is tried
  `attempts` times; then that passage is recorded as not read, and the manuscript
  does not pass.
- If the manuscript's files or record change, an old result is reported as stale
  and is not a pass.

## What may pass

`docs/automation.md` says what happens to each finding. In addition:

- A pass needs the rules to find nothing to return or hold, the text to be read,
  English, a Retraction Watch file, and a complete, sure reading by the model
  with no point raised. The last two can be switched off as above.
- Nothing the model says turns any other outcome into a pass.
- A point from the model counts only if its quotation is word for word in the
  manuscript. A reading in which any point was dropped counts as unsure.
- In a revision, "addressed" needs at least six words, quoted from new or changed
  text, that are not in the old version.
- **PDF text is not read.** For a PDF manuscript only the submission record is
  checked (title, abstract, authors, statements), and no model reads it. It never
  passes: it goes back to the authors if the record lacks something, and
  otherwise to an editor. ODT and RTF files are treated the same way. Under
  double-anonymous review a PDF as the file without names also stops a pass.

## Where the work is kept

In the database (`app.screening_jobs` and `app.screening_answers`), which no app
user can read. While a job is unfinished it holds the manuscript's text;
afterwards the reports, which name people but call an unpublished manuscript by a
mark only. **Database backups include them**, and the program does not delete
finished jobs. The folder `screening/jobs/` used before is no longer read; nothing
in the journal ever asked for screening then, so only trials by hand are in it.

The reports the journal shows are copied to their own records: the authors' report
(`public.author_reports`) and the editors' report, read only through
`public.screening_report`, which gives the title of another manuscript only to
somebody who may open it.

The server tries the model about once a minute while automation is on (a request
for its list of models, with no manuscript in it), and the screens say when it
does not answer.

## Trying it on a paper

```
node scripts/screen.mjs paper.docx --abstract abstract.txt --title "…" \
  --author "Full Name; Institution; 0000-0000-0000-0000" \
  --retractions retraction_watch.csv \
  --model http://127.0.0.1:8080/v1 --model-name qwen3-4b --review
```

It prints the authors' report, the editors' report and how long each part took.
`--old previous.docx --points points.txt` checks a revision; `--help` lists the
rest. Without a submission form, statements are looked for in the text only.
The command is part of the program's folder, not of the packaged install. Judge
each point yourself before relying on any of this.

## Limits

- Instructions to a machine reader are recognised only in a few English
  phrasings, in text, and in the hidden text, comments, headers, picture
  descriptions and properties of a Word file. Words that are hidden, white or
  tiny are put before an editor. Look-alike letters from other alphabets, text in
  pictures and other ways of hiding are not seen. An instruction phrased
  otherwise may keep the model quiet; the rules still decide on their own, but a
  quiet model is then not evidence of anything.
- A quotation shows that words are there, not that a point about them is right,
  or that new words answer a reviewer.
- Similarity covers only what the journal holds. Work held only as PDF is
  compared by title and abstract.
- Every other manuscript is compared each time. On invented text, on the computer
  used to write this, comparing 6,000 words with 500 documents of that length
  took 3.8 seconds; opening that many stored files was not timed. Reading an
  invented 49 MB file of 74,000 rows took 1.9 seconds, with about 390 MB of
  memory in use.
- Not load tested, and the engine has had no independent review.
