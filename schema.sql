-- ig-uwu-bot (Instagram -> Telegram new-post announcer on Cloudflare Workers): a small key/value store, as in the
-- SQLite version: ig_access_token, ig_token_updated_at (unix seconds), last_media_id.
-- ig_access_token is a credential (read-only Instagram Basic access to Julian's own account): only the app role can
-- read it, and the schema is not exposed over the Data API.
-- App role: ig_uwu_bot_app (password via scripts/provision.mjs ig_uwu_bot).
-- The Worker repo keeps an identical copy as schema.sql for its tests: change both together.

create schema if not exists ig_uwu_bot;

create table if not exists ig_uwu_bot.state (
  key        text primary key,
  value      text not null,
  updated_at timestamptz not null default now()
);

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'ig_uwu_bot_app') then
    create role ig_uwu_bot_app nologin;
  end if;
end $$;

revoke all on schema ig_uwu_bot from public;
grant usage on schema ig_uwu_bot to ig_uwu_bot_app;
grant select, insert, update, delete on all tables in schema ig_uwu_bot to ig_uwu_bot_app;
alter default privileges in schema ig_uwu_bot grant select, insert, update, delete on tables to ig_uwu_bot_app;
