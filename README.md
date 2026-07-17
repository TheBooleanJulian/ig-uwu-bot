# ig-uwu-bot

Watches your own `xymiku.39` Instagram account and auto-posts to Telegram
whenever a new post goes up: cover image, caption snippet, link, and a
friendly uwu CTA.

**No scraping, no stored password, no ban risk.** Since you own the
account, this uses Meta's official *Instagram API with Instagram Login*
(the same mechanism legit feed-embed/scheduling tools use) — it's just a
normal OAuth-authorized app reading your own account's media list.

## How it works

- `main.py` is a FastAPI app with a background asyncio poll loop.
- Every `POLL_INTERVAL_SECONDS` (default 15 min) it calls
  `GET graph.instagram.com/me/media` and compares the newest post's id to
  the last-seen one in SQLite.
- New post → sends the cover image + caption preview + permalink + CTA to
  Telegram via `bot.send_photo`. First run just baselines (won't blast
  your whole back-catalog into the chat).
- There's no official "new post" webhook — Meta's own guidance for this
  use case is polling the media list, so that's what this does, well
  within the ~200 calls/hour rate limit at a 15 min interval.
- Access token refreshes itself automatically every
  `TOKEN_REFRESH_AFTER_SECONDS` (default 5 days) — long-lived tokens last
  ~60 days and are refreshable, so as long as the bot keeps running you
  never have to re-auth manually.

## One-time setup

### 1. Convert the IG account to Professional
Instagram app → Settings → Account type and tools → Switch to
Professional Account → **Creator** is enough, you do **not** need a linked
Facebook Page for this flow.

### 2. Create a Meta App
- Go to [developers.facebook.com](https://developers.facebook.com/apps) →
  Create App → choose a type that lets you add the **Instagram** product
  (Business Login for Instagram).
- Add the **Instagram** product to the app.
- Under its settings, add a redirect URI — this must exactly match
  `INSTAGRAM_REDIRECT_URI` in your `.env`, e.g.
  `https://your-app.zeabur.app/oauth/callback`.
- Copy the **Instagram App ID** and **App Secret** into `.env`.

### 3. Deploy first, connect second
Deploy to Zeabur (or run locally with a tunnel) *before* you have a token —
that's fine, the bot just logs "no token yet" and waits.

1. Set all the env vars from `.env.example`, including a random
   `SETUP_SECRET` you make up yourself.
2. Once it's running, visit:
   `https://your-app.zeabur.app/oauth/start?key=<your SETUP_SECRET>`
3. Log in with the `xymiku.39` account when prompted, approve access.
4. You'll land on a page that says "✅ connected!" — that's it. The token
   is now stored in SQLite and refreshes itself from then on.

### 4. Persistent volume
Attach a persistent volume at the working directory on Zeabur so
`bot_state.db` (which holds the token + last-seen post) survives
redeploys. Without it you'd have to redo step 3 after every deploy.

## Tuning the vibe

Wording lives in `build_caption()` in `main.py` — adjust emoji/tone or the
CTA line there.

## Notes

- `instagram_business_basic` scope only grants read access to *your own*
  account's profile + media — it can't touch anyone else's account, and
  publishing/DM scopes aren't requested at all.
- If Meta ever adds a genuine "new post" webhook for this product, this
  could be simplified to push-based delivery instead of polling — worth
  checking their changelog occasionally, but polling every 15 min is
  cheap and reliable in the meantime.
