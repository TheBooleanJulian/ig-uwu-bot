<p align="center"><img src=".github/assets/hero.png" alt="IG UwU Bot: Watches your Instagram account and auto-announces new posts to Telegram — no scraping, no stored password, no ban risk" width="100%"></p>

<div align="center">

# ig-uwu-bot

**Watches your Instagram account and auto-announces new posts to Telegram — no scraping, no stored password, no ban risk.**

![Cloudflare Workers](https://img.shields.io/badge/-Cloudflare%20Workers-F38020?logo=cloudflare&logoColor=white)
![Supabase](https://img.shields.io/badge/-Supabase-3FCF8E?logo=supabase&logoColor=white)
![License](https://img.shields.io/badge/license-AGPLv3%20%2B%20Commercial-00D4C8.svg)

</div>

---

## What it does

ig-uwu-bot uses Meta's official *Instagram API with Instagram Login* — the same OAuth mechanism used by legitimate scheduling tools — to watch your own Instagram account for new posts. Whenever one appears, it sends the cover image, a caption preview, the permalink, and a friendly uwu-flavoured CTA to a Telegram chat. Because there's no official new-post webhook, a Cron Trigger checks `GET /me/media` every 15 minutes, well inside Meta's rate limits. The access token refreshes itself automatically, so once you complete the one-time OAuth flow you never have to re-authenticate manually.

## Features

- Detects new Instagram posts by diffing the latest media ID against the stored last-seen ID
- Sends cover image + caption snippet + permalink + CTA to Telegram (`sendPhoto`, or text when there is no cover)
- Baselines on first run — won't flood the chat with your entire back-catalog
- Self-refreshing long-lived OAuth token (refreshes every 5 days by default, tokens last ~60 days)
- Secret-gated `/oauth/start` endpoint so only you can trigger the connect flow on a public URL, plus a one-time `state` check on the callback
- A failed Telegram send is retried on the next run

## Tech Stack

| Layer | Choice |
|---|---|
| Runtime | Cloudflare Worker, Cron Trigger every 15 min, [thebooleanjulian-bot-core](https://github.com/TheBooleanJulian/thebooleanjulian-bot-core) JS edition |
| State | Supabase Postgres via Hyperdrive, schema `ig_uwu_bot` (token, its age, last post) |
| Hosting | Cloudflare Workers at `ig-uwu-bot.thebooleanjulian.dev` |

## Screenshots

Demo chat with sample data, drawn from the bot's own message code. It is not a capture of a real Telegram conversation.

![Demo chat: announcement of a new Instagram post with its cover picture and link](docs/screenshots/demo-chat.png)

## Quick Start

```bash
git clone https://github.com/TheBooleanJulian/ig-uwu-bot
cd ig-uwu-bot
npm install
npm test            # the cron check and OAuth flow against an embedded Postgres, Instagram and Telegram faked
```

## Configuration

Secrets (`npx wrangler secret put <NAME>`; for `npx wrangler dev`, copy `.dev.vars.example` to `.dev.vars`):

| Secret | Description |
|---|---|
| `BOT_TOKEN` | Bot token from @BotFather (was `TELEGRAM_BOT_TOKEN`) |
| `TELEGRAM_CHAT_ID` | Chat/channel ID to post announcements to |
| `INSTAGRAM_APP_ID` | Instagram App ID from Meta Developer dashboard |
| `INSTAGRAM_APP_SECRET` | Instagram App Secret from Meta Developer dashboard |
| `SETUP_SECRET` | Random string required as `?key=` on `/oauth/start` to protect the connect flow |

Vars in `wrangler.jsonc`: `IG_HANDLE` (your handle, used in the message), `INSTAGRAM_REDIRECT_URI`
(must exactly match a redirect URI on the Meta app), `TOKEN_REFRESH_AFTER_SECONDS` (default `432000`, 5 days),
`CAPTION_PREVIEW_CHARS` (default `180`). The check interval is the cron schedule (`*/15 * * * *`).

## Project Structure

```
ig-uwu-bot/
|-- worker.js          cron check, OAuth routes, /health
|-- core.js            caption, cover image, token age, OAuth helpers (pure)
|-- schema.sql         copy of the thebooleanjulian-db migration, for tests
|-- wrangler.jsonc
`-- test/
```

## Deployment

1. **Database.** In `thebooleanjulian-db`: `node scripts/apply.mjs <supabase.env> --only 20261210090100`, then `node scripts/provision.mjs <supabase.env> ig_uwu_bot <secrets/db>`. It prints a Hyperdrive id.
2. **Config.** Put that id in `wrangler.jsonc`, uncomment `hyperdrive` and `routes`, and set `IG_HANDLE`.
3. **Secrets.** The five above.
4. **Meta app.** Add `https://ig-uwu-bot.thebooleanjulian.dev/oauth/callback` as a valid OAuth redirect URI.
5. **Deploy.** `npx wrangler deploy`, then open `/healthz` (postgres should say `ok`).
6. **Connect once.** Visit `https://ig-uwu-bot.thebooleanjulian.dev/oauth/start?key=<SETUP_SECRET>` and approve. The next cron run sets the baseline; posts after that are announced.
7. Shut down the Zeabur service, and add the repo to `thebooleanjulian-bot-core/deploy/workers-fleet.json` so bot-core updates redeploy it.

## Status / Roadmap

- [x] OAuth connect flow with secret-gated endpoint
- [x] Polling loop with state diffing (SQLite, now Postgres)
- [x] Telegram photo announcements with caption preview + permalink
- [x] Automatic token refresh
- [x] `IG_HANDLE` moved to env var
- [x] Ported to a Cloudflare Worker (Cron Trigger) with tests and CI
- [ ] Configurable message template via env var (currently requires editing `buildCaption()` in `core.js`)
- [ ] Watch for when Meta adds a genuine new-post webhook and switch to push-based delivery

## Changelog

- **2026-12-10** — Ported from FastAPI + SQLite on Zeabur to a Cloudflare Worker on a 15-minute Cron Trigger, state in Supabase. Adds an OAuth `state` check on the callback, constant-time setup-key check, tests and CI. `TELEGRAM_BOT_TOKEN` is now `BOT_TOKEN`.
- **2026-07-17** — Initial release: full Instagram-to-Telegram cross-poster with OAuth flow, poll loop, SQLite state store, and auto token refresh. `IG_HANDLE` extracted to env var in the same session.

<!-- tbj:license:start · managed by tbj-brand — edits inside are overwritten -->
## License

This project is dual licensed.

- **Community Edition** — [GNU Affero General Public License v3 (AGPLv3)](LICENSE). Free to use, modify, and self-host. If you distribute a modified version or run it as a network service, you must make the corresponding source available.
- **Commercial License** — for organisations that want to embed, modify, or distribute this software without AGPLv3's obligations. See [COMMERCIAL-LICENSE.md](COMMERCIAL-LICENSE.md).
<!-- tbj:license:end -->

---

<div align="center">
<sub>Built by <a href="https://github.com/TheBooleanJulian">@TheBooleanJulian</a></sub>
</div>
