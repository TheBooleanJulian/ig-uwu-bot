// node --test   worker.js against a real (embedded) Postgres: PGlite runs schema.sql, and a small adapter gives it the
// postgres.js tagged-template shape (env.SQL, as bot-core/db allows). Instagram and Telegram are stubbed on global fetch.
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import worker, { checkAndPost } from '../worker.js';
import { buildCaption, coverImageUrl, needsRefresh, safeEqual, cookie } from '../core.js';

let pg;
before(async () => {
  pg = new PGlite();
  await pg.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
});
beforeEach(() => pg.exec('truncate ig_uwu_bot.state'));

const sql = async (strings, ...values) => {
  const text = strings.reduce((acc, s, i) => acc + s + (i < values.length ? `$${i + 1}` : ''), '');
  return (await pg.query(text, values)).rows;
};
sql.end = async () => {};
const state = async () => Object.fromEntries((await pg.query('select key, value from ig_uwu_bot.state')).rows.map((r) => [r.key, r.value]));
const put = (k, v) => pg.query('insert into ig_uwu_bot.state (key, value) values ($1, $2)', [k, String(v)]);

const POST = { id: 'm2', caption: 'hello world', media_type: 'IMAGE', media_url: 'https://cdn/img.jpg', permalink: 'https://instagram.com/p/x' };

function setup({ media = POST, refreshFails = false, telegramFails = false } = {}) {
  const tg = [];
  const ig = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    if (u.host === 'api.telegram.org') {
      tg.push({ method: u.pathname.split('/').pop(), body: JSON.parse(init.body) });
      if (telegramFails) return Response.json({ ok: false, description: 'nope' }, { status: 400 });
      return Response.json({ ok: true, result: {} });
    }
    ig.push({ path: u.pathname, params: Object.fromEntries(u.searchParams), body: init.body ? String(init.body) : null });
    if (u.pathname === '/refresh_access_token') return refreshFails ? Response.json({ error: { type: 'OAuthException' } }, { status: 400 }) : Response.json({ access_token: 'tok-refreshed' });
    if (u.pathname === '/me/media') return Response.json({ data: media ? [media] : [] });
    if (u.pathname === '/oauth/access_token') return Response.json({ access_token: 'tok-short' });
    if (u.pathname === '/access_token') return Response.json({ access_token: 'tok-long' });
    throw new Error(`unexpected fetch ${u}`);
  };
  const env = {
    SQL: sql, BOT_TOKEN: '123:abc', TELEGRAM_CHAT_ID: '@chan', IG_HANDLE: 'miku', SETUP_SECRET: 'setup-key',
    INSTAGRAM_APP_ID: 'app1', INSTAGRAM_APP_SECRET: 'appsecret', INSTAGRAM_REDIRECT_URI: 'https://ig.example/oauth/callback'
  };
  return { env, tg, ig };
}
const NOW = 1_800_000_000;
const get = (env, path, headers = {}) => worker.fetch(new Request(`https://ig.example${path}`, { headers }), env, { waitUntil() {} });

test('caption, cover image, refresh age, helpers', () => {
  assert.equal(buildCaption(POST, 'miku'), '🎀✨ new post from miku just landed, uwu~ ✨🎀\n\nhello world\n\n👉 go take a peek: https://instagram.com/p/x');
  assert.equal(buildCaption({ permalink: 'p' }, 'miku'), '🎀✨ new post from miku just landed, uwu~ ✨🎀\n\n👉 go take a peek: p');
  assert.ok(buildCaption({ caption: 'é'.repeat(200), permalink: 'p' }, 'm').includes('é'.repeat(180) + '…'));
  assert.equal(coverImageUrl({ media_type: 'VIDEO', media_url: 'v.mp4', thumbnail_url: 't.jpg' }), 't.jpg');
  assert.equal(coverImageUrl({ media_type: 'IMAGE', media_url: 'i.jpg' }), 'i.jpg');
  assert.equal(coverImageUrl({ media_type: 'IMAGE' }), null);
  assert.equal(needsRefresh(NOW - 432000, NOW, 432000), true);
  assert.equal(needsRefresh(NOW - 10, NOW, 432000), false);
  assert.equal(needsRefresh(null, NOW, 432000), true);
  assert.equal(safeEqual('a', 'a'), true);
  assert.equal(safeEqual('a', 'ab'), false);
  assert.equal(safeEqual('', ''), false);
  assert.equal(safeEqual(null, undefined), false);
  assert.equal(cookie('x=1; ig_oauth_state=abc', 'ig_oauth_state'), 'abc');
});

test('no token: nothing fetched or sent', async () => {
  const { env, tg, ig } = setup();
  await checkAndPost(env, NOW);
  assert.equal(ig.length + tg.length, 0);
});

test('first run sets a baseline, then only a new post is announced, once', async () => {
  const { env, tg } = setup();
  await put('ig_access_token', 'tok'); await put('ig_token_updated_at', NOW);
  await checkAndPost(env, NOW);
  assert.equal(tg.length, 0);
  assert.equal((await state()).last_media_id, 'm2');
  await checkAndPost(env, NOW);
  assert.equal(tg.length, 0);

  await pg.query("update ig_uwu_bot.state set value = 'm1' where key = 'last_media_id'");
  await checkAndPost(env, NOW);
  assert.equal(tg.length, 1);
  assert.equal(tg[0].method, 'sendPhoto');
  assert.equal(tg[0].body.chat_id, '@chan');
  assert.equal(tg[0].body.photo, 'https://cdn/img.jpg');
  assert.match(tg[0].body.caption, /new post from miku/);
  assert.equal((await state()).last_media_id, 'm2');
});

test('a post without a cover is sent as text; a failed send is retried next run', async () => {
  let s = setup({ media: { id: 'm3', permalink: 'p', media_type: 'IMAGE' } });
  await put('ig_access_token', 'tok'); await put('ig_token_updated_at', NOW); await put('last_media_id', 'm1');
  await checkAndPost(s.env, NOW);
  assert.equal(s.tg[0].method, 'sendMessage');

  await pg.query("update ig_uwu_bot.state set value = 'm1' where key = 'last_media_id'");
  s = setup({ telegramFails: true });
  await checkAndPost(s.env, NOW);
  assert.equal((await state()).last_media_id, 'm1');
});

test('an old token is refreshed; a failed refresh keeps the old one', async () => {
  let s = setup();
  await put('ig_access_token', 'tok'); await put('ig_token_updated_at', NOW - 6 * 86400); await put('last_media_id', 'm2');
  await checkAndPost(s.env, NOW);
  let st = await state();
  assert.equal(st.ig_access_token, 'tok-refreshed');
  assert.equal(Number(st.ig_token_updated_at), NOW);
  assert.equal(s.ig.find((c) => c.path === '/me/media').params.access_token, 'tok-refreshed');

  await pg.exec('truncate ig_uwu_bot.state');
  s = setup({ refreshFails: true });
  await put('ig_access_token', 'tok'); await put('ig_token_updated_at', NOW - 6 * 86400); await put('last_media_id', 'm2');
  await checkAndPost(s.env, NOW);
  st = await state();
  assert.equal(st.ig_access_token, 'tok');
  assert.equal(s.ig.find((c) => c.path === '/me/media').params.access_token, 'tok');
});

test('OAuth: key required, state cookie checked, token stored', async () => {
  const { env, ig } = setup();
  assert.equal((await get(env, '/oauth/start?key=wrong')).status, 403);
  assert.equal((await get(env, '/oauth/start')).status, 403);
  assert.equal((await get(env, '/oauth/start?key=setup-key', {})).status, 302);
  const start = await get(env, '/oauth/start?key=setup-key');
  const loc = new URL(start.headers.get('Location'));
  assert.equal(loc.host, 'www.instagram.com');
  assert.equal(loc.searchParams.get('scope'), 'instagram_business_basic');
  const st = loc.searchParams.get('state');
  assert.match(start.headers.get('Set-Cookie'), new RegExp(`ig_oauth_state=${st};.*HttpOnly; Secure; SameSite=Lax`));

  // Wrong or missing state: refused before any token exchange.
  assert.equal((await get(env, `/oauth/callback?code=abc&state=${st}`)).status, 400);
  assert.equal((await get(env, `/oauth/callback?code=abc&state=other`, { Cookie: `ig_oauth_state=${st}` })).status, 400);
  assert.equal(ig.length, 0);
  assert.equal((await get(env, '/oauth/callback?error=%3Cscript%3E')).status, 400);
  assert.doesNotMatch(await (await get(env, '/oauth/callback?error=%3Cscript%3E')).text(), /<script>/);

  const ok = await get(env, `/oauth/callback?code=abc%23_&state=${st}`, { Cookie: `ig_oauth_state=${st}` });
  assert.equal(ok.status, 200);
  assert.match(await ok.text(), /connected/);
  assert.match(ig[0].body, /code=abc(&|$)/); // the stray #_ is stripped
  assert.equal((await state()).ig_access_token, 'tok-long');
});

test('/health keeps its old shape; /healthz checks postgres; POST refused', async () => {
  const { env } = setup();
  await put('last_media_id', 'm9');
  assert.deepEqual(await (await get(env, '/health')).json(), { status: 'ok', connected: false, last_media_id: 'm9', poll_interval_seconds: 900 });
  assert.equal((await (await get(env, '/healthz')).json()).checks.postgres, 'ok');
  const post = await worker.fetch(new Request('https://ig.example/oauth/start', { method: 'POST' }), env, {});
  assert.equal(post.status, 405);
});
