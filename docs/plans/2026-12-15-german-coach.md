# German Coach Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A single-user, phone-friendly web app that corrects German text through Codex CLI (ChatGPT plan) with a copy-paste fallback, tracks error patterns, exports Anki cards and shows the daily routine.

**Architecture:** One Node.js 24 process, no npm dependencies: `node:http` serves a static page and a JSON API, `node:sqlite` stores data in `/data/coach.db`, and `child_process` runs `codex exec` for corrections. Built as a Docker image on the dev PC, moved to the home server via Portainer image import, run as its own Portainer stack.

**Tech Stack:** Node 24 (`node:test`, `node:sqlite`, `node:http`), vanilla HTML/CSS/JS, `@openai/codex` CLI, Docker, Portainer.

**Spec:** `docs/design.md`

## Global Constraints
- Error pattern labels (fixed set): `verb-position`, `adjective-ending`, `gender`, `case-preposition`, `separable-verb`, `konjunktiv`, `word-choice`, `spelling`, `other`.
- Explanations in English, one line. Up to 3 chunks per correction.
- Codex timeout 60 s; on any failure the UI falls back to copy-paste and keeps the text.
- Start date 2026-12-15; measurement dates week 0/6/12 = 2026-12-15, 2027-01-26, 2027-03-09.
- Daily checklist items: `shadowing`, `anki`, `write-first`, `log-sentences`.
- Max input 5000 characters.
- Server: stack `language-coach`, data under `E:/docker/language-coach/` (`data/`, `codex/`), `restart: unless-stopped`, `TZ=Europe/Berlin`, free host port (check first). Never handle the Codex login token; the user signs in.
- No git commits unless the user asks.

## Review Focus
1. Codex or ChatGPT answer wraps JSON in prose or ```json fences → still parsed (test in Task 1).
2. Correct German text → empty error list saved, word count still counted toward errors/100 words (Task 2).
3. Tabs, newlines, quotes, umlauts/ß in fields → Anki TSV stays one card per line, UTF-8 (Task 2).
4. Codex not signed in or binary missing → `/api/correct` returns fallback within the timeout, not a 500 (Task 3).
5. Empty or >5000-char input → 400 with a clear message, nothing saved (Task 4).

---

### Task 1: Prompt and result parsing

**Files:**
- Create: `src/prompt.js`
- Test: `test/prompt.test.js`

**Interfaces:**
- Produces: `PATTERNS: string[]`; `buildPrompt(text: string, target?: string): string`; `RESULT_SCHEMA: object` (JSON Schema); `parseResult(raw: string): {corrected: string, errors: {pattern, wrong, right, explanation}[], chunks: {phrase, meaning, example}[]}` — throws `Error` on invalid input.

- [ ] **Step 1: Failing tests** — `parseResult` accepts plain JSON; accepts JSON inside ```json fences with prose before/after; maps unknown pattern to `other`; caps chunks at 3; throws on missing `corrected`. `buildPrompt('Ich habe gestern gegangen.')` contains the text, every PATTERNS label, and the words "empty list" (anti-goal: no invented errors).
- [ ] **Step 2:** `node --test test/prompt.test.js` → FAIL (module missing).
- [ ] **Step 3:** Implement. Parsing: take substring from first `{` to last `}`, `JSON.parse`, validate.
- [ ] **Step 4:** Run → PASS.

### Task 2: Storage

**Files:**
- Create: `src/db.js`
- Test: `test/db.test.js`

**Interfaces:**
- Consumes: result shape from Task 1.
- Produces: `openDb(path: string)` returning `{ saveCorrection(text, result, mode): number, stats(days=14): {byPattern: {pattern,count}[], top3: string[], perWeek: {week, words, errors, per100}[]}, recentErrors(limit=50), ankiTsv(markExported=true): string, getDay(date): Record<item,bool>, setItem(date, item, done), getSettings(): {startDate, target|null}, setTarget(pattern|null), currentTarget(): string|null }`.

- [ ] **Step 1: Failing tests** (`:memory:` db): saving a result with 2 errors and 1 chunk then `stats()` counts both patterns; saving a result with 0 errors still adds words to `perWeek`; `ankiTsv()` returns one line per error/chunk with tabs/newlines in fields replaced by spaces, second call returns empty (already exported); `currentTarget()` = manual target if set, else top pattern of last 14 days; `setItem/getDay` round-trips; `getSettings().startDate === '2026-12-15'` by default.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement with `DatabaseSync` from `node:sqlite`; tables `corrections, errors, chunks, checklist, settings`. Week key = ISO week `YYYY-Www`. Anki front for an error: the wrong snippet + `(pattern)`; back: right + explanation. Chunk front: meaning; back: phrase + example.
- [ ] **Step 4:** Run → PASS.

### Task 3: Codex runner

**Files:**
- Create: `src/codex.js`
- Test: `test/codex.test.js`

**Interfaces:**
- Produces: `runCodex(prompt: string, {bin='codex', timeoutMs=60000, schemaPath}): Promise<string>` (last agent message text); `codexStatus({bin}): Promise<{ready: boolean, detail: string}>`.

- [ ] **Step 1:** Check the real CLI flags: in a `node:24-slim` container with `@openai/codex` installed, run `codex exec --help` and `codex login status --help`; note the flags for non-interactive run, skip-git check, read-only sandbox, output schema and last-message file.
- [ ] **Step 2: Failing tests** with a fake `bin` (a small node script in `test/fixtures/`): success echoes the message → resolved; non-zero exit → rejects with stderr in message; sleeping script with `timeoutMs: 200` → rejects with "timeout" and the child is killed; missing binary → rejects (no throw escaping).
- [ ] **Step 3:** Implement with `spawn` in a fresh `fs.mkdtemp` folder, args from Step 1, read the last-message file, remove the temp folder after.
- [ ] **Step 4:** Run → PASS.

### Task 4: HTTP server and API

**Files:**
- Create: `src/server.js`, `package.json` (`"type":"module"`, scripts `start`, `test`)
- Test: `test/server.test.js`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces: `createServer({db, runCodex, codexStatus, publicDir}): http.Server`. Routes: `GET /api/status` → `{codex}`; `POST /api/correct {text}` → `{mode:'codex', id, result}` or `{mode:'fallback', prompt, reason}`; `POST /api/correct/manual {text, answer}` → `{id, result}` or 400; `GET /api/stats`; `GET /api/errors`; `GET /api/anki.tsv` (`text/tab-separated-values; charset=utf-8`, attachment); `GET /api/today?date=` / `POST /api/today {date,item,done}`; `GET /api/settings` / `POST /api/settings {target}`; anything else → static file from `publicDir` (no path traversal).

- [ ] **Step 1: Failing tests** (server on port 0, fakes injected): correct with fake codex returning valid JSON → mode codex and saved; fake codex rejecting → mode fallback with prompt containing the text, status 200; empty text and 5001 chars → 400; manual with fenced answer → saved; `GET /../package.json` → 404.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement; `main` block reads `PORT` (default 8080), `DATA_DIR` (default `/data`).
- [ ] **Step 4:** `npm test` → all PASS.

### Task 5: Web page

**Files:**
- Create: `public/index.html`, `public/app.js`, `public/style.css`

- [ ] **Step 1:** Four tabs: **Korrigieren** (textarea, button, spinner "Codex korrigiert… bis zu 60 s", result: corrected text, errors as cards with pattern badge, chunks; fallback panel with prompt + copy button + paste box + save), **Meine Fehler** (target pattern, top 3, bar list per pattern, per-week errors/100 words, recent errors), **Heute** (4 checkboxes for today, target, next measurement date), **Anki** (download button, import hint). Codex status badge in header. Mobile-first, readable at 375 px.
- [ ] **Step 2:** Run `npm start` locally with `DATA_DIR=./tmpdata`, open in the browser pane, exercise fallback path (no codex locally), mobile viewport check, console has no errors.

### Task 6: Docker image and local container test

**Files:**
- Create: `Dockerfile`, `docker-compose.yml`, `.dockerignore`, `README.md`

- [ ] **Step 1:** Dockerfile: `node:24-slim`, `npm i -g @openai/codex@<pinned version from Task 3>`, copy `src public package.json`, `ENV DATA_DIR=/data CODEX_HOME=/codex`, `EXPOSE 8080`, non-root `node` user, `HEALTHCHECK` on `/api/status`.
- [ ] **Step 2:** `docker build -t language-coach:1.0.0 .` then run locally with temp volumes; `curl /api/status` → `codex.ready:false`; POST correct → fallback.
- [ ] **Step 3:** Compose (for Portainer): image `language-coach:1.0.0`, `pull_policy: never`, `restart: unless-stopped`, `TZ=Europe/Berlin`, volumes `E:/docker/language-coach/data:/data`, `E:/docker/language-coach/codex:/codex`, port `<free>:8080`.
- [ ] **Step 4:** README: Codex sign-in (`codex login --device-auth` in the Portainer container console, user does it), backup paths, update steps.
- [ ] **Step 5:** `docker save language-coach:1.0.0 -o language-coach-1.0.0.tar`.

### Task 7: Deploy on the home server (Portainer, Claude in Chrome)

- [ ] **Step 1:** Portainer → Containers: list published host ports; pick a free one (prefer 8095 if free). Report.
- [ ] **Step 2:** Portainer → Images → Import the tar (file upload); confirm `language-coach:1.0.0` is listed.
- [ ] **Step 3:** Create the `E:/docker/language-coach/` folders if Docker doesn't auto-create bind paths (Docker Desktop creates them; verify after deploy).
- [ ] **Step 4:** Stacks → Add stack `language-coach` with the compose file; deploy; read logs; open `http://192.168.50.102:<port>` → page loads, status shows "not signed in".
- [ ] **Step 5:** Hand over to the user: sign in to Codex in the container console. Then a real correction test end-to-end.
- [ ] **Step 6:** Log of changes (stack, port, image, paths). Ask about optional extras (`deutsch.peanut` in Pi-hole, Homer tile, Uptime Kuma monitor) — do none without a yes.
