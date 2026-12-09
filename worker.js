// ig-uwu-bot on Cloudflare Workers: announces new Instagram posts in a Telegram chat, uwu edition.
//
//   cron */15 * * * *    refresh the IG token when it is old, fetch the latest post, announce it if it is new
//   GET /oauth/start?key=<SETUP_SECRET>   one-time "connect Instagram" (Instagram API with Instagram Login)
//   GET /oauth/callback                   Meta redirects here; stores the long-lived token
//   GET /health                           same JSON as before (connected, last_media_id, poll interval)
//   GET /healthz                          bot-core health JSON; / and /status branded page
//
// Meta has no "new post" webhook (its guidance is to poll the media list), so this polls on a Cron Trigger.
// State (IG token, its age, last announced post) lives in schema ig_uwu_bot, via Hyperdrive. The bot only sends:
// it never receives Telegram updates, so there is no Telegram webhook.

import { log, api, healthz, statusPage, serveBrand } from 'thebooleanjulian-bot-core';
import { withDb, dbCheck } from 'thebooleanjulian-bot-core/db';
import {
  IG_GRAPH_BASE, IG_OAUTH_TOKEN_URL, authorizeUrl, buildCaption, cookie, coverImageUrl, escapeHtml, needsRefresh, num, safeEqual
} from './core.js';

const STATE_COOKIE = 'ig_oauth_state';
const POLL_INTERVAL_SECONDS = 900; // the cron schedule in wrangler.jsonc

// ── state (schema ig_uwu_bot) ──────────────────────────────────────────────
const getState = async (env, key) =>
  (await withDb(env, null, (sql) => sql`select value from ig_uwu_bot.state where key = ${key}`))[0]?.value ?? null;
const setState = (env, key, value) => withDb(env, null, (sql) => sql`
  insert into ig_uwu_bot.state (key, value) values (${key}, ${String(value)})
  on conflict (key) do update set value = excluded.value, updated_at = now()`);

// ── instagram ──────────────────────────────────────────────────────────────
async function igJson(url, init) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(15000) });
  const body = await res.json().catch(() => ({}));
  // Never put the URL in the error: it carries the token or the app secret.
  if (!res.ok) throw new Error(`instagram ${res.status} ${body?.error?.type || body?.error_type || ''}`.trim());
  return body;
}

async function exchangeCode(env, code) {
  const short = await igJson(IG_OAUTH_TOKEN_URL, {
    method: 'POST',
    body: new URLSearchParams({
      client_id: env.INSTAGRAM_APP_ID, client_secret: env.INSTAGRAM_APP_SECRET,
      grant_type: 'authorization_code', redirect_uri: env.INSTAGRAM_REDIRECT_URI, code
    })
  });
  const u = new URL(`${IG_GRAPH_BASE}/access_token`);
  u.searchParams.set('grant_type', 'ig_exchange_token');
  u.searchParams.set('client_secret', env.INSTAGRAM_APP_SECRET);
  u.searchParams.set('access_token', short.access_token);
  return (await igJson(u)).access_token; // valid ~60 days
}

async function ensureFreshToken(env, nowSeconds) {
  const token = await getState(env, 'ig_access_token');
  if (!token) return null;
  const refreshAfter = num(env.TOKEN_REFRESH_AFTER_SECONDS, 5 * 86400);
  if (!needsRefresh(await getState(env, 'ig_token_updated_at'), nowSeconds, refreshAfter)) return token;
  try {
    const u = new URL(`${IG_GRAPH_BASE}/refresh_access_token`);
    u.searchParams.set('grant_type', 'ig_refresh_token');
    u.searchParams.set('access_token', token);
    const fresh = (await igJson(u)).access_token;
    await setState(env, 'ig_access_token', fresh);
    await setState(env, 'ig_token_updated_at', nowSeconds);
    log.info('refreshed Instagram access token');
    return fresh;
  } catch (err) {
    log.error('token refresh failed, will retry next run', { error: err.message });
    return token;
  }
}

async function fetchLatestMedia(token) {
  const u = new URL(`${IG_GRAPH_BASE}/me/media`);
  u.searchParams.set('fields', 'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp');
  u.searchParams.set('access_token', token);
  u.searchParams.set('limit', '1');
  return (await igJson(u)).data?.[0] ?? null;
}

// ── the check ──────────────────────────────────────────────────────────────
export async function checkAndPost(env, nowSeconds = Date.now() / 1000) {
  const token = await ensureFreshToken(env, nowSeconds);
  if (!token) return log.warn('no Instagram token yet: visit /oauth/start?key=... to connect');

  let latest;
  try {
    latest = await fetchLatestMedia(token);
  } catch (err) {
    return log.error('failed to fetch latest media', { error: err.message });
  }
  if (!latest) return log.info('no media returned');

  const lastId = await getState(env, 'last_media_id');
  if (lastId == null) {
    // Baseline on the first run: don't blast the whole history.
    await setState(env, 'last_media_id', latest.id);
    return log.info('baseline set, nothing sent on first run', { media_id: latest.id });
  }
  if (latest.id === lastId) return log.info('no new post');

  const caption = buildCaption(latest, env.IG_HANDLE || 'your_ig_handle', num(env.CAPTION_PREVIEW_CHARS, 180));
  const cover = coverImageUrl(latest);
  try {
    if (cover) await api(env, 'sendPhoto', { chat_id: env.TELEGRAM_CHAT_ID, photo: cover, caption });
    else await api(env, 'sendMessage', { chat_id: env.TELEGRAM_CHAT_ID, text: caption });
    await setState(env, 'last_media_id', latest.id);
    log.info('posted new IG post to Telegram', { media_id: latest.id });
  } catch (err) {
    log.error('failed to send Telegram message', { error: err.message }); // last_media_id unchanged: retried next run
  }
}

// ── http ───────────────────────────────────────────────────────────────────
const html = (body, status = 200, headers = {}) =>
  new Response(`<!doctype html><meta charset="utf-8"><p>${body}</p>`, {
    status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...headers }
  });
const clearState = `${STATE_COOKIE}=; Path=/oauth; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;

function oauthStart(request, env) {
  const key = new URL(request.url).searchParams.get('key');
  if (!env.SETUP_SECRET || !safeEqual(key, env.SETUP_SECRET)) return html('forbidden', 403);
  // A one-time state value ties the callback to this browser, so nobody can connect a different IG account.
  const state = crypto.randomUUID();
  return new Response(null, {
    status: 302,
    headers: {
      Location: authorizeUrl(env.INSTAGRAM_APP_ID, env.INSTAGRAM_REDIRECT_URI, state),
      'Set-Cookie': `${STATE_COOKIE}=${state}; Path=/oauth; Max-Age=600; HttpOnly; Secure; SameSite=Lax`,
      'Cache-Control': 'no-store'
    }
  });
}

async function oauthCallback(request, env) {
  const params = new URL(request.url).searchParams;
  const error = params.get('error');
  if (error) return html(`Authorization failed: ${escapeHtml(error)}`, 400, { 'Set-Cookie': clearState });
  const code = (params.get('code') || '').split('#', 1)[0]; // Meta appends a stray #_ sometimes
  if (!code) return html('Missing code param.', 400);
  if (!safeEqual(params.get('state'), cookie(request.headers.get('Cookie'), STATE_COOKIE))) {
    return html('This link has expired. Start again from /oauth/start.', 400, { 'Set-Cookie': clearState });
  }
  let token;
  try {
    token = await exchangeCode(env, code);
  } catch (err) {
    log.error('OAuth token exchange failed', { error: err.message });
    return html('Token exchange failed — check server logs.', 500, { 'Set-Cookie': clearState });
  }
  await setState(env, 'ig_access_token', token);
  await setState(env, 'ig_token_updated_at', Date.now() / 1000);
  log.info('Instagram account connected');
  return html('✅ connected! you can close this tab, uwu~', 200, { 'Set-Cookie': clearState });
}

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('method not allowed', { status: 405 });

    const brand = serveBrand(request);
    if (brand) return brand;
    if (pathname === '/oauth/start') return oauthStart(request, env);
    if (pathname === '/oauth/callback') return oauthCallback(request, env);
    if (pathname === '/health') {
      return Response.json({
        status: 'ok',
        connected: (await getState(env, 'ig_access_token')) != null,
        last_media_id: await getState(env, 'last_media_id'),
        poll_interval_seconds: POLL_INTERVAL_SECONDS
      });
    }
    if (pathname === '/healthz') return healthz(env, { checks: { postgres: await dbCheck(env, ctx) } });
    if (pathname === '/' || pathname === '/status') {
      return statusPage(env, {
        name: 'ig-uwu-bot',
        icon: '🎀',
        description: `Announces each new Instagram post from ${env.IG_HANDLE || 'the account'} in Telegram, checked every 15 minutes.`,
        ok: (await dbCheck(env, ctx)) === 'ok',
        commands: []
      });
    }
    return new Response('not found', { status: 404 });
  },

  async scheduled(event, env) {
    await checkAndPost(env).catch((err) => log.error('check failed', { error: err.message }));
  }
};
