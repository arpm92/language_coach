# Language Coach

A small self-hosted web app for practising languages, one tab per language (e.g. German, Spanish, Japanese). You create the languages yourself (**+** in the top bar). For each language:

- **Correct** – paste a text (email draft, chat message, daily log). You get the corrected text, each error labeled with an error pattern and a one-line explanation, plus up to 3 useful phrases.
- **Practice** – a short random writing topic plus a grammar structure to use, picked from your weakest grammar pattern. Check your answer: normal correction plus a verdict on whether you used the structure.
- **Cards** – spaced repetition of your own errors and phrases, in the browser. Space shows the answer, keys 1–4 rate (Again / Hard / Good / Easy). Up to 20 new cards per day.
- **Errors** – your patterns over the last 14 days, your 2-week grammar target, errors per 100 words (or characters for Japanese/Chinese) per week, recent errors (you can delete a correction).
- **Today** – daily checklist (shadowing, cards, practice, write-first, log sentences) and the measurement dates (weeks 0, 6, 12).
- **⚙ Settings** – level, native language, explanation language, goal, the error patterns (proposed by Codex when you create the language, editable), **Reset** (clears the language's data and restarts the dates) and **Delete**. Both ask you to type the language name.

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
docker build -t language-coach:2.0.0 .
```

On the home server the image is built in Portainer → **Images → Build a new image → Upload** from a source archive (`git archive -o src.tar HEAD`), because the image tar is too big to upload.

## Deploy on the home server (Portainer)

1. Build `language-coach:<version>` in Portainer as above.
2. Portainer → **Stacks → Add stack** `language-coach` → paste [docker-compose.yml](docker-compose.yml) (check the host port is free first) → Deploy.
3. Open `http://<server>:8095`. The badge shows *Codex: not signed in* until you sign in.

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

Build a new tag (e.g. `2.0.1`), change the tag in the stack and redeploy. Data stays in the volumes.

### Upgrading from 1.x

On first start, 2.0 copies `coach.db` to `coach.db.bak-v1` and moves all v1 data into a language called **German** (B1/B2, native Spanish). The log says `Migrated v1 data into the language "German"`. The Anki export is gone; cards are reviewed in the **Cards** tab, and v1 errors and phrases become cards too.

## Notes

- OpenAI recommends API keys for automated Codex use; signing in with a ChatGPT plan works today but could change. The copy-paste fallback keeps the app usable if it does.
- Each correction, topic or pattern proposal takes about 5–20 s and counts against your plan's Codex usage.
