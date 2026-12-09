// Pure helpers for ig-uwu-bot: the announcement text, the cover image, token age, OAuth URL and state checks.
// No I/O here. Wording is carried over unchanged from the Python version.

export const IG_OAUTH_AUTHORIZE_URL = 'https://www.instagram.com/oauth/authorize';
export const IG_OAUTH_TOKEN_URL = 'https://api.instagram.com/oauth/access_token';
export const IG_GRAPH_BASE = 'https://graph.instagram.com';

export const num = (v, fallback) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : fallback);

export function buildCaption(media, handle, previewChars = 180) {
  const raw = String(media.caption || '').trim();
  const chars = Array.from(raw); // count characters, not UTF-16 units, so an emoji is never cut in half
  let preview = chars.slice(0, previewChars).join('');
  if (chars.length > previewChars) preview += '…';
  const lines = [`🎀✨ new post from ${handle} just landed, uwu~ ✨🎀`, ''];
  if (preview) lines.push(preview, '');
  lines.push(`👉 go take a peek: ${media.permalink}`);
  return lines.join('\n');
}

// Videos/reels don't expose a usable image via media_url the way photos do: thumbnail_url is the cover for those.
export function coverImageUrl(media) {
  if (['VIDEO', 'CAROUSEL_ALBUM'].includes(media.media_type) && media.thumbnail_url) return media.thumbnail_url;
  return media.media_url || media.thumbnail_url || null;
}

// Long-lived tokens last ~60 days; refresh once they are older than refreshAfterSeconds.
export const needsRefresh = (updatedAtSeconds, nowSeconds, refreshAfterSeconds) =>
  nowSeconds - (Number(updatedAtSeconds) || 0) >= refreshAfterSeconds;

export function authorizeUrl(appId, redirectUri, state) {
  const u = new URL(IG_OAUTH_AUTHORIZE_URL);
  u.searchParams.set('client_id', appId);
  u.searchParams.set('redirect_uri', redirectUri);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', 'instagram_business_basic');
  u.searchParams.set('state', state);
  return u.toString();
}

// Constant-time string comparison, for the setup key and the OAuth state.
export function safeEqual(a, b) {
  const x = new TextEncoder().encode(String(a ?? ''));
  const y = new TextEncoder().encode(String(b ?? ''));
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0 && x.length > 0;
}

export function cookie(header, name) {
  for (const part of String(header || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

export const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
