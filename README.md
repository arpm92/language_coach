# Language Coach (Deutsch Coach)

A small self-hosted web app for practising German at B1/B2 → C1:

- **Korrigieren** – paste German text (an email draft, a Teams message, your daily log). You get the corrected text, each error labeled with its pattern (verb position, adjective ending, gender, …) and a one-line explanation, plus up to 3 useful B2/C1 phrases.
- **Meine Fehler** – your error patterns over the last 14 days, your current 2-week grammar target, errors per 100 words per week.
- **Heute** – the daily routine checklist (shadowing, Anki, write-first, log sentences) and the measurement dates (weeks 0, 6, 12).
- **Anki** – download new errors and phrases as a TSV file that Anki imports directly. Each card is exported once.

Corrections come from your **ChatGPT subscription** through the [Codex CLI](https://developers.openai.com/codex/auth), running inside the container. No API key. If Codex is not signed in or fails, the app shows the prompt so you can paste it into ChatGPT yourself and paste the answer back; your text is never lost.

Single user, no login: run it only on your home network or behind a VPN.

## Stack

Node.js 24 with no npm dependencies (`node:http`, `node:sqlite`), vanilla HTML/CSS/JS, `@openai/codex` CLI. Design: [docs/design.md](docs/design.md) · Plan: [docs/plans](docs/plans/).

## Run locally

```bash
npm test
PORT=8099 DATA_DIR=./tmpdata npm start   # http://localhost:8099
```

Without Codex installed, corrections use the copy-paste fallback.

## Build the image

```bash
docker build -t language-coach:1.0.0 .
docker save language-coach:1.0.0 -o language-coach-1.0.0.tar
```

## Deploy on the home server (Portainer)

1. Portainer → **Images → Import** → upload `language-coach-1.0.0.tar`.
2. Portainer → **Stacks → Add stack** `language-coach` → paste [docker-compose.yml](docker-compose.yml) (check the host port is free first) → Deploy.
3. Open `http://<server>:8095`. The badge shows *Codex: nicht angemeldet* until you sign in.

### Sign in to Codex (once, done by you)

In Portainer → Containers → `language-coach` → **Console** (user `node`, `/bin/sh`):

```sh
codex login --device-auth
```

Open the link on your phone or laptop, enter the code and sign in with your ChatGPT account. The sign-in is saved in the Docker named volume `language-coach-codex` and survives restarts and redeploys. (It can't live on a Windows bind mount such as `E:/docker/...`: Codex needs file locking and atomic renames there and fails with *Permission denied*.) Check with `codex login status`.

Alternative: sign in with Codex on another PC and copy its `~/.codex/auth.json` into the container with `docker cp auth.json language-coach:/codex/auth.json`.

`auth.json` is a credential: don't commit, share or back it up to a public place.

## Data and backup

- `E:/docker/language-coach/data/coach.db` – everything you saved (SQLite). Back up this file.
- Docker volume `language-coach-codex` – Codex sign-in (`/codex` in the container).

## Update

Rebuild with a new tag (e.g. `1.0.1`), import it in Portainer, change the tag in the stack and redeploy. Data stays in the volumes.

## Notes

- OpenAI recommends API keys for automated Codex use; signing in with a ChatGPT plan works today but could change. The copy-paste fallback keeps the app usable if it does.
- Each correction takes about 5–20 s and counts against your plan's Codex usage.
