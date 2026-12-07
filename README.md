<p align="center"><img src=".github/assets/hero.png" alt="IG UwU Bot: Watches your Instagram account and auto-announces new posts to Telegram — no scraping, no stored password, no ban risk" width="100%"></p>

<div align="center">

# ig-uwu-bot

**Watches your Instagram account and auto-announces new posts to Telegram — no scraping, no stored password, no ban risk.**

![Python](https://img.shields.io/badge/-Python-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/-FastAPI-009688?logo=fastapi&logoColor=white)
![SQLite](https://img.shields.io/badge/-SQLite-003B57?logo=sqlite&logoColor=white)
![Zeabur](https://img.shields.io/badge/-Zeabur-6C5CE7)
![License](https://img.shields.io/badge/license-AGPLv3%20%2B%20Commercial-00D4C8.svg)

</div>

---

## What it does

ig-uwu-bot uses Meta's official *Instagram API with Instagram Login* — the same OAuth mechanism used by legitimate scheduling tools — to watch your own Instagram account for new posts. Whenever one appears, it sends the cover image, a caption preview, the permalink, and a friendly uwu-flavoured CTA to a Telegram chat. Because there's no official new-post webhook, it polls `GET /me/media` every 15 minutes, well inside Meta's rate limits. The access token refreshes itself automatically, so once you complete the one-time OAuth flow you never have to re-authenticate manually.

## Features

- Detects new Instagram posts by diffing the latest media ID against a SQLite state store
- Sends cover image + caption snippet + permalink + CTA to Telegram via `bot.send_photo`
- Baselines on first run — won't flood the chat with your entire back-catalog
- Self-refreshing long-lived OAuth token (refreshes every 5 days by default, tokens last ~60 days)
- Secret-gated `/oauth/start` endpoint so only you can trigger the connect flow on a public URL
- Single `main.py` — FastAPI app + background asyncio poll loop in one file

## Tech Stack

| Layer | Choice |
|---|---|
| Backend | FastAPI + SQLite |
| Bot | python-telegram-bot (polling) |
| Hosting | Zeabur (push to master triggers deploy) |

## Screenshots

_Screenshots coming soon._

## Quick Start

```bash
git clone https://github.com/TheBooleanJulian/ig-uwu-bot
cd ig-uwu-bot
pip install -r requirements.txt
cp .env.example .env
# fill in .env, then:
python main.py
```

Once the app is running, complete the one-time OAuth flow:

```
https://<your-domain>/oauth/start?key=<SETUP_SECRET>
```

Log in with your Instagram account, approve access, and you'll see ✅ connected! The token is stored in SQLite and refreshes itself from then on.

## Configuration

| Variable | Required | Description |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | ✅ | Bot token from @BotFather |
| `TELEGRAM_CHAT_ID` | ✅ | Chat/channel ID to post announcements to |
| `INSTAGRAM_APP_ID` | ✅ | Instagram App ID from Meta Developer dashboard |
| `INSTAGRAM_APP_SECRET` | ✅ | Instagram App Secret from Meta Developer dashboard |
| `INSTAGRAM_REDIRECT_URI` | ✅ | OAuth callback URI registered on the Meta App (e.g. `https://your-app.zeabur.app/oauth/callback`) |
| `SETUP_SECRET` | ✅ | Random string required as `?key=` on `/oauth/start` to protect the connect flow |
| `IG_HANDLE` | ✅ | Your Instagram handle (used in announcement messages) |
| `POLL_INTERVAL_SECONDS` | — | How often to check for new posts (default: `900`, i.e. 15 min) |
| `TOKEN_REFRESH_AFTER_SECONDS` | — | How often to refresh the long-lived token (default: `432000`, i.e. 5 days) |
| `DB_PATH` | — | Path to the SQLite state file (default: `bot_state.db`) |
| `CAPTION_PREVIEW_CHARS` | — | Max characters of caption to include in the Telegram message (default: `180`) |

## Project Structure

```
ig-uwu-bot/
|-- main.py
|-- requirements.txt
|-- .env.example
`-- .gitignore
```

## Deployment

Deployed on Zeabur. Push to `master` triggers deploy.

> **Important:** attach a persistent volume at the working directory on Zeabur so `bot_state.db` survives redeploys. Without it the OAuth token and last-seen post ID are lost on every deploy, requiring you to redo the `/oauth/start` flow each time.

## Status / Roadmap

- [x] OAuth connect flow with secret-gated endpoint
- [x] Polling loop with SQLite state diffing
- [x] Telegram photo announcements with caption preview + permalink
- [x] Automatic token refresh
- [x] `IG_HANDLE` moved to env var
- [ ] Configurable message template via env var (currently requires editing `build_caption()` directly)
- [ ] Watch for when Meta adds a genuine new-post webhook and switch to push-based delivery

## Changelog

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
