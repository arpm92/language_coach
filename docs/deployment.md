# Deployment log — home server

Server: 192.168.50.102 (Docker Desktop on Windows, Portainer endpoint 3).

## 2026-12-15 — v1.0.0

| What | Value |
|---|---|
| Image | `language-coach:1.0.0`, built on the server via Portainer → Images → Build (upload of `git archive HEAD`, commit `b0de931`). Base `node:24-slim`, Codex CLI 0.177.4. |
| Stack | `language-coach` (Portainer stack id 18), new stack, compose = [docker-compose.yml](../docker-compose.yml) |
| Container | `language-coach`, `restart: unless-stopped`, `TZ=Europe/Berlin`, runs as user `node` |
| Port | host `8095` → container `8080` (checked free before deploy) |
| Data | `E:/docker/language-coach/data` (SQLite); Codex sign-in in named volume `language-coach-codex` (see below) |
| Pi-hole | Local DNS record `deutsch.peanut` → `192.168.50.102` |
| Nginx Proxy Manager | Proxy host `deutsch.peanut` → `http://host.docker.internal:8095`, HTTP only, public (same pattern as the other `.peanut` hosts) |
| Homer | Tile "Deutsch Coach" (`fas fa-language`, `http://deutsch.peanut`) appended to the **Tools** group in `E:/docker/homer/assets/config.yml`; backup `config.yml.bak-20261215-deutsch` |
| Uptime Kuma | HTTP monitor "Deutsch Coach" → `http://192.168.50.102:8095/`, 60 s interval, group **Tools** (monitor id 42). Not added to the status page `home`. |

## Codex sign-in

Not done by the deployer (credentials stay with the owner). In Portainer → Containers → `language-coach` → Console, user `node`:

```sh
codex login --device-auth
codex login status
```

### Fix 2026-12-15: Codex sign-in failed with "Permission denied"
`codex login` could not save `auth.json` on the Windows bind mount `E:/docker/language-coach/codex` (no file locking / atomic rename on Docker Desktop bind mounts; left `auth.json.lock` and `.tmp`). Stack updated: `/codex` is now the named volume `language-coach-codex`. The old folder `E:/docker/language-coach/codex` is no longer used and can be deleted by hand.

## 2026-12-15 — v1.0.1

`codex login` failed with "error sending request for url": `node:24-slim` has no system CA store (`/etc/ssl/certs` missing). Node bundles its own CAs, the Codex CLI does not. 1.0.1 installs `ca-certificates` and hides Codex `WARNING` lines in the status badge.

Built on the server the same way (Images → Build, upload of `git archive HEAD` at commit `2fbb59b`); stack `language-coach` updated to `image: language-coach:1.0.1`. Verified in the container: 297 certs, HTTPS to `auth.openai.com` with the system store → 200. Image `language-coach:1.0.0` is still on the server and can be removed by hand.

## 2026-12-15 — v2.0.0 (multi-language)

Built on the server (Images → Build, upload of `git archive HEAD` at commit `eaa7e83`, branch `v2`) as `language-coach:2.0.0`; stack `language-coach` updated to that tag (comment line changed to "multi-language coach"). Nothing else in the stack changed.

- On first start the app copied `E:/docker/language-coach/data/coach.db` to `coach.db.bak-v1` and moved the v1 data into the language **German** (log: `Migrated v1 data into the language "German"`). Verified: 3 errors and 27 words kept, Codex ready.
- Checked live: one Codex correction (≈10 s, saved as correction 2 in German) and one practice topic (≈6 s); page and `/js/main.js` served via `deutsch.peanut`.
- Images `language-coach:1.0.0` and `1.0.1` are still on the server and can be removed by hand. Keep `coach.db.bak-v1` until you're happy with 2.0.
- The Homer tile and Kuma monitor still say "Deutsch Coach"; rename them by hand if you like.
- Reset of German run on the owner's go-ahead (2026-12-15): corrections, errors, cards, topics and ticks cleared; settings, patterns and `coach.db.bak-v1` kept. Measurement dates: 15 Dec 2026, 26 Jan 2027, 9 Mar 2027.
