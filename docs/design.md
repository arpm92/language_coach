# German Coach — design

Date: 2026-12-15 · Size: small project · Status: waiting for approval

## Why
Alejandro speaks and reads German at B1/B2. Grammar, vocabulary and pronunciation hold him back. Most of the German he writes for work is drafted by an AI. This app turns his own daily German into practice: he writes, gets corrected, and drills only *his* recurring errors. Plan it supports: vault note `20 Areas/Personal/German Learning Plan.md`.

## Goals
- **Correct:** paste German text and get a corrected version plus a list of errors. Each error has a pattern label (e.g. `verb-position`, `adjective-ending`, `gender`, `case-preposition`, `separable-verb`, `konjunktiv`, `word-choice`, `spelling`) and a one-line explanation in English. Plus up to 3 better *chunks* (natural noun-verb pairs or phrases) for the same text.
- **My errors:** history of every error, with counts per pattern over time, the top 3 patterns, and errors per 100 words per week.
- **Anki export:** a TSV file (front = wrong sentence or chunk prompt, back = correct + explanation) that Anki imports directly. Cards already exported are marked so they aren't exported twice.
- **Today:** checklist for the daily routine (shadowing, Anki, write-first email, log sentences), stored per day. It shows the current 2-week grammar target and the measurement dates (week 0, 6, 12 from the start date 2026-12-15).
- Works well on a phone browser.

## Non-goals (v1)
- Pronunciation scoring or audio recording.
- Multiple users, accounts or login.
- Syncing with Anki or Obsidian automatically.
- Exposure to the internet.

## Anti-goals
- If a correction takes more than about 30 s or fails often, the habit breaks. A failure must fall back cleanly to copy-paste mode, never lose the text.
- Never invent errors to fill the list; correct text gives an empty list.

## Constraints
- Runs on a home server in Docker, home network or VPN only.
- AI comes from the user's **ChatGPT subscription**, not an API key.

## Approaches considered
1. **Codex CLI inside the container, signed in with the ChatGPT plan, plus copy-paste fallback — chosen.** One click when it works; fallback keeps the app usable if Codex auth or behavior changes. Trade-off: 5–20 s per correction, uses plan limits, OpenAI recommends API keys for automation so this path could change.
2. Copy-paste only — robust and setup-free, but two extra steps every time, which hurts the daily habit.
3. Anthropic/OpenAI API key — simplest technically, rejected: user wants to use the existing subscription.

## How it works (builder's calls, stated)
- **Stack:** Node.js 24, no npm dependencies for the app itself: `node:http` server, `node:sqlite` database file in a mounted volume, one static HTML/CSS/JS page with four tabs. Codex CLI (`@openai/codex`) installed in the same image.
- **Correction call:** the server runs `codex exec` non-interactively in an empty temp folder, read-only sandbox, with a fixed prompt and a JSON output schema; it parses the last message. Timeout 60 s. On error or timeout the UI switches to fallback.
- **Fallback:** the UI shows the exact prompt with a copy button; the user pastes it into ChatGPT, pastes the JSON answer back, and the server validates and saves it the same way.
- **Codex login:** a one-time step documented in the README (`docker exec -it language-coach codex login --device-auth`, or copy `auth.json` into the mounted `codex` volume). The app shows a status badge: Codex ready / not signed in.
- **Data:** tables `corrections` (text, corrected, word count, date), `errors` (pattern, wrong, right, explanation, exported flag), `chunks`, `checklist` (date, item, done), `settings` (start date, current target pattern).
- **Grammar target:** defaults to the top pattern of the last 14 days; can be set by hand.
- **Delivery:** `Dockerfile`, `docker-compose.yml` (port 8080, volumes `data/` and `codex/`), README with setup steps.

## Left to the builder
Exact UI styling, prompt wording, chart style for the pattern counts.
