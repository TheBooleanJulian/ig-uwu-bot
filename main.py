"""
IG -> Telegram "new post" announcer, uwu edition — official-API version.

Since you own the target IG account, this uses Meta's official
"Instagram API with Instagram Login" (instagram_business_basic scope)
instead of scraping. No password is ever stored, no risk to the account —
it's the same kind of access any legitimate feed-embed/scheduling tool uses.

Flow:
  1. Deploy this app somewhere with a public HTTPS URL (Zeabur etc).
  2. Visit  https://<your-domain>/oauth/start?key=<SETUP_SECRET>
     and log in with the IG account once. That's the only manual step —
     everything after is automatic.
  3. The bot polls /me/media periodically, diffs against the last-seen
     post, and announces new ones to Telegram with the cover image,
     a caption preview, the permalink, and a CTA.

No official "new post" webhook exists (Meta's own guidance is to poll
the media list) — see README for details.
"""

import asyncio
import logging
import os
import sqlite3
import time
from contextlib import asynccontextmanager

import requests
from dotenv import load_dotenv
from fastapi import FastAPI, Query
from fastapi.responses import HTMLResponse, RedirectResponse
from telegram import Bot

load_dotenv()

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("ig-uwu-bot")

# ---------------------------------------------------------------------------
# config
# ---------------------------------------------------------------------------
TELEGRAM_BOT_TOKEN = os.environ["TELEGRAM_BOT_TOKEN"]
TELEGRAM_CHAT_ID = os.environ["TELEGRAM_CHAT_ID"]

INSTAGRAM_APP_ID = os.environ["INSTAGRAM_APP_ID"]
INSTAGRAM_APP_SECRET = os.environ["INSTAGRAM_APP_SECRET"]
# must exactly match a redirect URI registered on the Meta App, e.g.
# https://your-app.zeabur.app/oauth/callback
INSTAGRAM_REDIRECT_URI = os.environ["INSTAGRAM_REDIRECT_URI"]
# random string only you know — required as ?key= on /oauth/start so a
# stranger who finds your public URL can't hijack the connect flow
SETUP_SECRET = os.environ["SETUP_SECRET"]

IG_HANDLE = os.environ.get("IG_HANDLE", "your_ig_handle")

POLL_INTERVAL_SECONDS = int(os.environ.get("POLL_INTERVAL_SECONDS", "900"))  # 15 min
TOKEN_REFRESH_AFTER_SECONDS = int(os.environ.get("TOKEN_REFRESH_AFTER_SECONDS", str(5 * 86400)))  # every 5 days
DB_PATH = os.environ.get("DB_PATH", "bot_state.db")
CAPTION_PREVIEW_CHARS = int(os.environ.get("CAPTION_PREVIEW_CHARS", "180"))

IG_OAUTH_AUTHORIZE_URL = "https://www.instagram.com/oauth/authorize"
IG_OAUTH_TOKEN_URL = "https://api.instagram.com/oauth/access_token"
IG_GRAPH_BASE = "https://graph.instagram.com"

bot = Bot(token=TELEGRAM_BOT_TOKEN)

# ---------------------------------------------------------------------------
# tiny key/value state store — last seen media id + the IG token
# ---------------------------------------------------------------------------
def init_db():
    conn = sqlite3.connect(DB_PATH)
    conn.execute("CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT)")
    conn.commit()
    conn.close()


def get_state(key: str):
    conn = sqlite3.connect(DB_PATH)
    row = conn.execute("SELECT value FROM state WHERE key = ?", (key,)).fetchone()
    conn.close()
    return row[0] if row else None


def set_state(key: str, value: str):
    conn = sqlite3.connect(DB_PATH)
    conn.execute(
        "INSERT INTO state (key, value) VALUES (?, ?) "
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (key, value),
    )
    conn.commit()
    conn.close()


# ---------------------------------------------------------------------------
# instagram oauth
# ---------------------------------------------------------------------------
def exchange_code_for_short_lived_token(code: str) -> str:
    resp = requests.post(
        IG_OAUTH_TOKEN_URL,
        data={
            "client_id": INSTAGRAM_APP_ID,
            "client_secret": INSTAGRAM_APP_SECRET,
            "grant_type": "authorization_code",
            "redirect_uri": INSTAGRAM_REDIRECT_URI,
            "code": code,
        },
        timeout=15,
    )
    resp.raise_for_status()
    return resp.json()["access_token"]


def exchange_for_long_lived_token(short_lived_token: str) -> str:
    resp = requests.get(
        f"{IG_GRAPH_BASE}/access_token",
        params={
            "grant_type": "ig_exchange_token",
            "client_secret": INSTAGRAM_APP_SECRET,
            "access_token": short_lived_token,
        },
        timeout=15,
    )
    resp.raise_for_status()
    return resp.json()["access_token"]  # valid ~60 days


def refresh_long_lived_token(token: str) -> str:
    resp = requests.get(
        f"{IG_GRAPH_BASE}/refresh_access_token",
        params={"grant_type": "ig_refresh_token", "access_token": token},
        timeout=15,
    )
    resp.raise_for_status()
    return resp.json()["access_token"]


def ensure_fresh_token() -> str | None:
    token = get_state("ig_access_token")
    if not token:
        return None

    last_refresh = float(get_state("ig_token_updated_at") or 0)
    if time.time() - last_refresh >= TOKEN_REFRESH_AFTER_SECONDS:
        try:
            token = refresh_long_lived_token(token)
            set_state("ig_access_token", token)
            set_state("ig_token_updated_at", str(time.time()))
            logger.info("Refreshed Instagram access token")
        except Exception:
            logger.exception("Token refresh failed — will retry next cycle")
    return token


# ---------------------------------------------------------------------------
# instagram media
# ---------------------------------------------------------------------------
def fetch_latest_media(token: str) -> dict | None:
    resp = requests.get(
        f"{IG_GRAPH_BASE}/me/media",
        params={
            "fields": "id,caption,media_type,media_url,thumbnail_url,permalink,timestamp",
            "access_token": token,
            "limit": 1,
        },
        timeout=15,
    )
    resp.raise_for_status()
    data = resp.json().get("data", [])
    return data[0] if data else None


# ---------------------------------------------------------------------------
# message building — friendly / uwu tone
# ---------------------------------------------------------------------------
def build_caption(media: dict) -> str:
    raw_caption = (media.get("caption") or "").strip()
    preview = raw_caption[:CAPTION_PREVIEW_CHARS]
    if len(raw_caption) > CAPTION_PREVIEW_CHARS:
        preview += "…"

    permalink = media["permalink"]

    lines = [f"🎀✨ new post from {IG_HANDLE} just landed, uwu~ ✨🎀", ""]
    if preview:
        lines.append(preview)
        lines.append("")
    lines.append(f"👉 go take a peek: {permalink}")

    return "\n".join(lines)


def cover_image_url(media: dict) -> str | None:
    # videos/reels don't expose a usable image via media_url directly the
    # same way photos do — thumbnail_url is the right cover image for those
    if media.get("media_type") in ("VIDEO", "CAROUSEL_ALBUM") and media.get("thumbnail_url"):
        return media["thumbnail_url"]
    return media.get("media_url") or media.get("thumbnail_url")


# ---------------------------------------------------------------------------
# core check
# ---------------------------------------------------------------------------
async def check_and_post():
    loop = asyncio.get_running_loop()

    token = ensure_fresh_token()
    if not token:
        logger.warning("No Instagram token yet — visit /oauth/start?key=... to connect")
        return

    try:
        latest = await loop.run_in_executor(None, fetch_latest_media, token)
    except Exception:
        logger.exception("Failed to fetch latest media")
        return

    if latest is None:
        logger.info("No media returned.")
        return

    last_id = get_state("last_media_id")

    if last_id is None:
        # baseline on first run — don't blast the whole history
        set_state("last_media_id", latest["id"])
        logger.info("Baseline set to %s (no message sent on first run)", latest["id"])
        return

    if latest["id"] == last_id:
        logger.info("No new post.")
        return

    caption = build_caption(latest)
    cover_url = cover_image_url(latest)

    try:
        if cover_url:
            await bot.send_photo(chat_id=TELEGRAM_CHAT_ID, photo=cover_url, caption=caption)
        else:
            await bot.send_message(chat_id=TELEGRAM_CHAT_ID, text=caption)
        set_state("last_media_id", latest["id"])
        logger.info("Posted new IG post %s to Telegram", latest["id"])
    except Exception:
        logger.exception("Failed to send Telegram message")


async def poll_loop():
    while True:
        await check_and_post()
        await asyncio.sleep(POLL_INTERVAL_SECONDS)


# ---------------------------------------------------------------------------
# fastapi app — health check + one-time OAuth connect flow
# ---------------------------------------------------------------------------
@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    task = asyncio.create_task(poll_loop())
    yield
    task.cancel()


app = FastAPI(lifespan=lifespan)


@app.get("/health")
async def health():
    return {
        "status": "ok",
        "connected": get_state("ig_access_token") is not None,
        "last_media_id": get_state("last_media_id"),
        "poll_interval_seconds": POLL_INTERVAL_SECONDS,
    }


@app.get("/oauth/start")
async def oauth_start(key: str = Query(...)):
    if key != SETUP_SECRET:
        return HTMLResponse("forbidden", status_code=403)
    url = (
        f"{IG_OAUTH_AUTHORIZE_URL}"
        f"?client_id={INSTAGRAM_APP_ID}"
        f"&redirect_uri={INSTAGRAM_REDIRECT_URI}"
        f"&response_type=code"
        f"&scope=instagram_business_basic"
    )
    return RedirectResponse(url)


@app.get("/oauth/callback")
async def oauth_callback(code: str | None = None, error: str | None = None):
    if error:
        return HTMLResponse(f"<p>Authorization failed: {error}</p>", status_code=400)
    if not code:
        return HTMLResponse("<p>Missing code param.</p>", status_code=400)

    code = code.split("#", 1)[0]  # Meta appends a stray #_ sometimes

    try:
        short_token = exchange_code_for_short_lived_token(code)
        long_token = exchange_for_long_lived_token(short_token)
    except Exception:
        logger.exception("OAuth token exchange failed")
        return HTMLResponse("<p>Token exchange failed — check server logs.</p>", status_code=500)

    set_state("ig_access_token", long_token)
    set_state("ig_token_updated_at", str(time.time()))
    logger.info("Instagram account connected successfully")
    return HTMLResponse("<p>✅ connected! you can close this tab, uwu~</p>")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="0.0.0.0", port=int(os.environ.get("PORT", "8000")))
