// Applies Zukan's schema + migrations to an in-memory Postgres (PGlite) with
// Supabase auth/storage stubs, then runs RLS/behavior assertions.
//
// PGlite isn't a project dependency; run from any scratch dir:
//   mkdir /tmp/pgt && cd /tmp/pgt && npm i @electric-sql/pglite@0.2.17
//   cp <repo>/supabase/tests/rls.test.mjs . && node rls.test.mjs <repo>
// Add a case here whenever a policy or security-definer function changes.
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const repo = process.argv[2];
const db = new PGlite({ extensions: { pg_trgm } });

const stubs = `
create role anon; create role authenticated; create role service_role;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text,
  raw_user_meta_data jsonb default '{}', raw_app_meta_data jsonb default '{"provider": "email"}', created_at timestamptz default now(), email_confirmed_at timestamptz);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean);
create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql as $$ select string_to_array(name, '/') $$;
grant usage on schema public, auth to anon, authenticated, service_role;
`;

const files = [
  "supabase-schema.sql",
  "supabase/migrations/001_media_catalog.sql",
  "supabase/migrations/002_discovery.sql",
  "supabase/migrations/002_profile_banner.sql",
  "supabase/migrations/003_drop_email_lookup.sql",
  "supabase/migrations/004_baseline_untracked_tables.sql",
  "supabase/migrations/005_privacy_safety.sql",
  "supabase/migrations/006_posts.sql",
  "supabase/migrations/007_moderation_notifications.sql",
  "supabase/migrations/008_feed_taste.sql",
  "supabase/migrations/009_collab_recs.sql",
  "supabase/migrations/010_direct_messages.sql",
  "supabase/migrations/011_profile_relationships.sql",
  "supabase/migrations/012_palette.sql",
  "supabase/migrations/013_onboarding.sql",
  "supabase/migrations/014_color_mode.sql",
];

let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? "PASS" : "FAIL"}  ${msg}`); if (!cond) failures++; };

await db.exec(stubs);
for (const f of files) {
  try { await db.exec(readFileSync(join(repo, f), "utf8")); console.log(`applied ${f}`); }
  catch (e) { console.log(`ERROR in ${f}: ${e.message}`); process.exit(1); }
}
// idempotency: re-run everything from 004 on
for (const f of files.slice(5)) {
  try { await db.exec(readFileSync(join(repo, f), "utf8")); }
  catch (e) { console.log(`RE-RUN ERROR in ${f}: ${e.message}`); process.exit(1); }
}
console.log("re-run of 004–014 OK (idempotent)");

// Supabase's default grants
await db.exec(`
grant select, insert, update, delete on all tables in schema public to anon, authenticated, service_role;
grant usage, select on all sequences in schema public to anon, authenticated, service_role;
`);

const q = async (sql, params) => (await db.query(sql, params)).rows;
const as = async (uid, sql, params) => {
  await db.exec(`set role ${uid ? "authenticated" : "anon"}; select set_config('request.jwt.claim.sub', '${uid ?? ""}', false);`);
  try { return (await db.query(sql, params)).rows; }
  finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
};
const tryAs = async (uid, sql, params) => { try { await as(uid, sql, params); return null; } catch (e) { return e.message; } };

const mk = async (name, birth, extra = {}) => {
  const meta = JSON.stringify({ username: name, ...(birth ? { birth_date: birth } : {}) });
  const [r] = await q(`insert into auth.users (email, raw_user_meta_data, created_at, email_confirmed_at)
                       values ($1, $2::jsonb, now() - interval '200 days', now()) returning id`, [`${name}@x.test`, meta]);
  return r.id;
};

process.on("unhandledRejection", (e) => { console.log("UNCAUGHT:", e.message, "|", e.internalQuery ?? "", "|", e.where ?? ""); process.exit(1); });
const alice = await mk("alice", "1995-01-01");
const bob = await mk("bob", "1990-06-01");
const carol = await mk("carol", "1992-02-02");
const teen = await mk("tina", "2011-03-03");
const noAge = await mk("oauthuser", null);

let kidErr = null;
try { await mk("kid", "2018-01-01"); } catch (e) { kidErr = e.message; }
ok(kidErr && kidErr.includes("zukan_under_13"), "under-13 signup is rejected");

const [tp] = await q(`select is_teen, profile_visibility, list_visibility, manual_follow_approval from profiles where id = $1`, [teen]);
ok(tp.is_teen && tp.profile_visibility === "followers" && tp.manual_follow_approval, "teen gets safe defaults");
ok((await q(`select 1 from user_private where user_id = $1`, [noAge])).length === 0, "no birth date → no user_private row (age prompt later)");
ok((await q(`select 1 from user_settings where user_id = $1`, [alice])).length === 1, "settings row auto-created");

// onboarding: new accounts are flagged pending; Google-style sign-ups (no
// username/DOB in metadata) always get a valid, unique profile
const [am] = await q(`select raw_app_meta_data from auth.users where id = $1`, [alice]);
ok(am.raw_app_meta_data.onboarding === "pending" && am.raw_app_meta_data.provider === "email", "new account marked onboarding pending (other app_metadata kept)");
const g1 = (await q(`insert into auth.users (email) values ('alice@gmail.test') returning id`))[0].id;
const g2 = (await q(`insert into auth.users (email) values ('first.last+x@gmail.test') returning id`))[0].id;
const g3 = (await q(`insert into auth.users (email) values ('a@gmail.test') returning id`))[0].id;
const gnames = Object.fromEntries((await q(`select id, username from profiles where id in ($1, $2, $3)`, [g1, g2, g3])).map((r) => [r.id, r.username]));
ok(gnames[g1] && gnames[g1] !== "alice" && /^alice\d{4}$/.test(gnames[g1]), "taken email prefix → profile still created with unique name");
ok(gnames[g2] === "firstlastx", "email prefix sanitised to a valid username");
ok(gnames[g3] === "usera", "too-short prefix padded to 3+ chars");
ok((await q(`select 1 from user_private where user_id = $1`, [g1])).length === 0, "Google-style account has no birth date until onboarding");

// users can't flip server-managed profile columns
await as(alice, `update profiles set is_teen = true, account_state = 'active', bio = 'hi' where id = $1`, [alice]);
const [ap] = await q(`select is_teen, bio from profiles where id = $1`, [alice]);
ok(ap.is_teen === false && ap.bio === "hi", "own-profile update can't change is_teen");

// teen floors on settings
await as(teen, `update user_settings set show_adult_media = true, dm_policy = 'everyone' where user_id = $1`, [teen]);
const [ts] = await q(`select show_adult_media, dm_policy from user_settings where user_id = $1`, [teen]);
ok(!ts.show_adult_media && ts.dm_policy === "mutuals", "teen settings floors enforced");

// color scheme: own row only, known values only
ok((await q(`select palette from user_settings where user_id = $1`, [alice]))[0].palette === "vermilion", "palette defaults to vermilion");
await as(alice, `update user_settings set palette = 'sakura' where user_id = $1`, [alice]);
await as(alice, `update user_settings set palette = 'matcha' where user_id = $1`, [bob]);
const pals = Object.fromEntries((await q(`select user_id, palette from user_settings where user_id in ($1, $2)`, [alice, bob])).map((r) => [r.user_id, r.palette]));
ok(pals[alice] === "sakura" && pals[bob] === "vermilion", "palette: own update works, can't change someone else's");
ok((await tryAs(alice, `update user_settings set palette = 'hotdog' where user_id = $1`, [alice]))?.includes("user_settings_palette_check"), "palette: unknown value rejected");
await as(alice, `update user_settings set color_mode = 'light' where user_id = $1`, [alice]);
ok((await q(`select color_mode from user_settings where user_id = $1`, [alice]))[0].color_mode === "light", "color_mode: own update works");
ok((await tryAs(alice, `update user_settings set color_mode = 'neon' where user_id = $1`, [alice]))?.includes("user_settings_color_mode_check"), "color_mode: unknown value rejected");

// list visibility
await q(`update profiles set profile_visibility = 'private' where id = $1`, [carol]);
for (const [u, mal] of [[alice, 1], [alice, 2], [alice, 3], [alice, 4], [alice, 5], [bob, 1], [bob, 2], [bob, 3], [bob, 4], [bob, 5], [carol, 1]]) {
  await q(`insert into list_entries (user_id, mal_id, title, status, rating, progress) values ($1, $2, 't', 'completed', $3, 12)`,
    [u, mal, u === alice ? 5 + mal : 4 + mal]);
}
ok((await as(null, `select * from list_entries where user_id = $1`, [carol])).length === 0, "anon can't read a private profile's list");
ok((await as(null, `select * from list_entries where user_id = $1`, [alice])).length === 5, "anon can read a public list");

// follow requests
await as(bob, `insert into follows (follower_id, following_id) values ($1, $2)`, [bob, carol]);
const [fr] = await q(`select status from follows where follower_id = $1 and following_id = $2`, [bob, carol]);
ok(fr.status === "pending", "following a private account creates a request");
ok((await as(bob, `select * from list_entries where user_id = $1`, [carol])).length === 0, "pending follower can't see private list");
await as(carol, `update follows set status = 'accepted' where follower_id = $1 and following_id = $2`, [bob, carol]);
ok((await as(bob, `select * from list_entries where user_id = $1`, [carol])).length === 1, "accepted follower sees private list");
const selfAccept = await tryAs(bob, `update follows set status = 'accepted' where follower_id = $1`, [bob]);
await as(alice, `insert into follows (follower_id, following_id) values ($1, $2)`, [alice, bob]);
ok((await q(`select status from follows where follower_id = $1 and following_id = $2`, [alice, bob]))[0].status === "accepted", "following a public account is immediate");

// posts + visibility
const [p1] = await q(`insert into posts (author_id, body, audience) values ($1, 'public post', 'public') returning id`, [bob]);
const [p2] = await q(`insert into posts (author_id, body, audience) values ($1, 'followers only', 'followers') returning id`, [bob]);
await q(`insert into post_media_tags (post_id, media_type, mal_id, title) values ($1, 'anime', 1, 'Show')`, [p1.id]);
ok((await as(null, `select id from posts`)).length === 1, "anon sees only the public post");
ok((await as(alice, `select id from posts`)).length === 2, "follower sees followers-only post");
ok((await as(carol, `select id from posts`)).length === 1, "non-follower doesn't see followers-only post");
const insErr = await tryAs(bob, `insert into posts (author_id, body) values ($1, 'direct insert')`, [bob]);
ok(insErr !== null, "clients can't insert posts directly (pipeline only)");

// replies + counters
const [r1] = await q(`insert into posts (author_id, body, parent_id, root_id, depth) values ($1, 'reply', $2, $2, 1) returning id`, [alice, p1.id]);
await q(`insert into posts (author_id, body, parent_id, root_id, depth) values ($1, 'reply2', $2, $3, 2)`, [bob, r1.id, p1.id]);
let [c] = await q(`select reply_count, thread_count from posts where id = $1`, [p1.id]);
ok(c.reply_count === 1 && c.thread_count === 2, "reply/thread counters");
await q(`update posts set state = 'deleted' where id = $1`, [r1.id]);
[c] = await q(`select reply_count, thread_count from posts where id = $1`, [p1.id]);
ok(c.reply_count === 0 && c.thread_count === 1, "counters decrement on delete");

// reactions
await q(`insert into reactions (post_id, user_id, kind) values ($1, $2, 'fire')`, [p1.id, alice]);
await q(`insert into reactions (post_id, user_id, kind) values ($1, $2, 'fire')`, [p1.id, carol]);
await q(`update reactions set kind = 'peak' where post_id = $1 and user_id = $2`, [p1.id, carol]);
[c] = await q(`select reaction_count, reaction_counts from posts where id = $1`, [p1.id]);
ok(c.reaction_count === 2 && c.reaction_counts.fire === 1 && c.reaction_counts.peak === 1, "reaction counts incl. kind change");

// bookmarks private
await q(`insert into bookmarks (user_id, post_id) values ($1, $2)`, [alice, p1.id]);
ok((await as(bob, `select * from bookmarks`)).length === 0 && (await as(alice, `select * from bookmarks`)).length === 1, "bookmarks are private");
ok((await q(`select bookmark_count from posts where id = $1`, [p1.id]))[0].bookmark_count === 1, "bookmark counter");

// polls
const [pp] = await q(`insert into posts (author_id, kind, body) values ($1, 'poll', '') returning id`, [alice]);
await q(`insert into polls (post_id, question, closes_at) values ($1, 'Best?', now() + interval '1 day')`, [pp.id]);
const opts = await q(`insert into poll_options (post_id, position, label) values ($1, 0, 'A'), ($1, 1, 'B') returning id`, [pp.id]);
const v1 = (await q(`select cast_poll_vote($1, $2, array[$3]::uuid[]) as ok`, [pp.id, bob, opts[0].id]))[0].ok;
const v2 = (await q(`select cast_poll_vote($1, $2, array[$3]::uuid[]) as ok`, [pp.id, bob, opts[1].id]))[0].ok;
const v3 = (await q(`select cast_poll_vote($1, $2, array[$3, $4]::uuid[]) as ok`, [pp.id, carol, opts[0].id, opts[1].id]))[0].ok;
ok(v1 === true && v2 === false && v3 === false, "poll: one vote, no re-vote, no multi on single-choice");

// blocks
await q(`insert into follows (follower_id, following_id) values ($1, $2)`, [bob, alice]);
await q(`insert into blocks (blocker_id, blocked_id) values ($1, $2)`, [alice, bob]);
ok((await q(`select * from follows where (follower_id = $1 and following_id = $2) or (follower_id = $2 and following_id = $1)`, [alice, bob])).length === 0, "block removes follows both ways");
ok((await as(bob, `select * from profiles where id = $1`, [alice])).length === 0, "blocked user can't see blocker's profile");
ok((await as(alice, `select id from posts where author_id = $1`, [bob])).length === 0, "blocker doesn't see blocked user's posts");
const followBack = await tryAs(bob, `insert into follows (follower_id, following_id) values ($1, $2)`, [bob, alice]);
ok(followBack !== null, "blocked user can't re-follow");
ok((await as(bob, `select * from blocks`)).length === 0, "blocked user can't see the block row");

// notifications
await q(`select notify($1, 'reaction', 'reaction:post:x', $2, 'post', 'x', null)`, [bob, carol]);
await q(`select notify($1, 'reaction', 'reaction:post:x', $2, 'post', 'x', null)`, [bob, teen]);
await q(`select notify($1, 'reaction', 'reaction:post:x', $2, 'post', 'x', null)`, [bob, alice]); // blocked pair → skipped
const nts = await q(`select actor_count, actor_ids from notifications where recipient_id = $1`, [bob]);
ok(nts.length === 1 && nts[0].actor_count === 2, "notifications group; blocked actors skipped");
ok((await as(alice, `select * from notifications`)).length === 0, "notifications are private");

// rate limits
const toks = [];
for (let i = 0; i < 3; i++) toks.push((await q(`select take_token($1, 'post', 2, 1) as ok`, [carol]))[0].ok);
ok(toks.join() === "true,true,false", "token bucket limits bursts");
ok((await tryAs(carol, `select take_token($1, 'post', 100, 100)`, [carol])) !== null, "clients can't call take_token");

// reports
const [p3] = await q(`insert into posts (author_id, body) values ($1, 'bad') returning id`, [carol]);
await q(`select file_report($1, 'post', $2, $3, 'minor_safety', null, '{}'::jsonb)`, [alice, p3.id, carol]);
ok((await q(`select state from posts where id = $1`, [p3.id]))[0].state === "published", "single low-trust P0 report doesn't auto-hide");
await q(`select file_report($1, 'post', $2, $3, 'minor_safety', null, '{}'::jsonb)`, [bob, p3.id, carol]);
ok((await q(`select state from posts where id = $1`, [p3.id]))[0].state === "pending_review", "two P0 reports auto-hide pending review");
const [mc] = await q(`select priority, report_count from mod_cases where target_id = $1`, [p3.id]);
ok(mc.priority === 0 && mc.report_count === 2, "case merged with P0 priority");
ok((await as(alice, `select * from mod_cases`)).length === 0, "non-mods can't read the mod queue");
await q(`insert into moderators (user_id) values ($1)`, [teen]);
ok((await as(teen, `select * from mod_cases`)).length === 1, "moderators can read the queue");
await q(`delete from moderators where user_id = $1`, [teen]);

// trust
const lvl = (await q(`select refresh_user_trust($1) as l`, [alice]))[0].l;
ok(lvl === 1, `trust level computed (alice=${lvl})`);

// interest + compat + feed
await q(`delete from blocks`);
await q(`insert into media (id, media_type, title, source, genres) values
  ('00000000-0000-0000-0000-000000000001', 'anime', 'Show', 'test', '[{"mal_id":1,"name":"Action"},{"mal_id":2,"name":"Drama"}]')`);
await q(`insert into media_external_ids values ('00000000-0000-0000-0000-000000000001', 'mal', '1', 'anime')`);
await q(`select refresh_interest_profile($1)`, [alice]);
const [ip] = await q(`select genre_vec, media_affinity from user_interest_profiles where user_id = $1`, [alice]);
console.log(JSON.stringify(ip)); ok("Action" in ip.genre_vec && Object.keys(ip.media_affinity).length === 5 && ip.media_affinity["anime:5"] > ip.media_affinity["anime:1"], "interest profile built (higher-rated titles weigh more)");
const cmp = await as(alice, `select * from taste_compat_with($1)`, [bob]);
ok(cmp.length === 1 && cmp[0].score > 50 && cmp[0].shared_count === 5, `compat computed (score=${cmp[0]?.score})`);
ok((await as(alice, `select * from taste_compat_with($1)`, [carol])).length === 0, "no compat when list hidden from viewer");
ok((await as(alice, `select * from taste_compat_with($1)`, [teen])).length === 0, "no compat with non-mutual teen");
await q(`insert into follows (follower_id, following_id) values ($1, $2)`, [alice, bob]);
const fc = await q(`select * from feed_candidates($1, '{}'::jsonb)`, [alice]);
ok(fc.some((r) => r.post_id === p1.id) && fc.some((r) => r.post_id === p2.id), `feed candidates include followed posts (${fc.length})`);
ok(!fc.some((r) => r.post_id === p3.id), "feed excludes posts pending review");
const fcCarol = await q(`select * from feed_candidates($1, '{}'::jsonb)`, [carol]);
ok(!fcCarol.some((r) => r.post_id === p2.id), "feed respects followers-only audience");
const sp = await q(`select * from suggest_people($1)`, [alice]);
ok(Array.isArray(sp), `suggest_people runs (${sp.length})`);

// collab lists
const [cl] = await q(`insert into collab_lists (owner_id, title) values ($1, 'Party') returning id`, [alice]);
await q(`insert into collab_list_members (list_id, user_id, role) values ($1, $2, 'owner')`, [cl.id, alice]);
const [it] = await q(`insert into collab_list_items (list_id, media_type, mal_id, position) values ($1, 'anime', 1, 'a0') returning id`, [cl.id]);
await q(`insert into collab_list_votes values ($1, $2, 1), ($1, $3, 1)`, [it.id, alice, bob]);
ok((await q(`select score from collab_list_items where id = $1`, [it.id]))[0].score === 2, "collab vote score");
ok((await as(bob, `select * from collab_lists`)).length === 0 && (await as(alice, `select * from collab_lists`)).length === 1, "members-only collab list visibility");

// direct messages
const [cv] = await q(`insert into conversations (direct_key, created_by) values ('k1', $1) returning id`, [alice]);
await q(`insert into conversation_members (conversation_id, user_id, state) values ($1, $2, 'active'), ($1, $3, 'request')`, [cv.id, alice, bob]);
await q(`insert into messages (conversation_id, sender_id, body) values ($1, $2, 'hi bob')`, [cv.id, alice]);
await q(`insert into messages (conversation_id, sender_id, body, state) values ($1, $2, 'held one', 'pending_review')`, [cv.id, alice]);
ok((await as(bob, `select body from messages where conversation_id = $1`, [cv.id])).length === 1, "request recipient sees delivered message, not held one");
ok((await as(alice, `select body from messages where conversation_id = $1`, [cv.id])).length === 2, "sender sees own held message");
ok((await as(carol, `select * from messages where conversation_id = $1`, [cv.id])).length === 0, "non-members can't read messages");
ok((await as(carol, `select * from conversations where id = $1`, [cv.id])).length === 0, "non-members can't see conversations");
ok((await as(bob, `select my_unread_conversations() as n`))[0].n === 1, "unread count for recipient");
ok((await as(alice, `select my_unread_conversations() as n`))[0].n === 0, "no unread for sender");
ok((await tryAs(alice, `insert into messages (conversation_id, sender_id, body) values ($1, $2, 'x')`, [cv.id, alice])) !== null, "clients can't insert messages directly");
await q(`insert into blocks (blocker_id, blocked_id) values ($1, $2)`, [bob, alice]);
ok((await as(bob, `select * from messages where conversation_id = $1`, [cv.id])).length === 0, "blocked sender's messages hidden");
ok((await as(bob, `select my_unread_conversations() as n`))[0].n === 0, "blocked sender doesn't count as unread");
await q(`delete from blocks where blocker_id = $1`, [bob]);
await q(`update conversation_members set state = 'left' where conversation_id = $1 and user_id = $2`, [cv.id, bob]);
ok((await as(bob, `select * from messages where conversation_id = $1`, [cv.id])).length === 0, "left members can't read");
const [mid] = await q(`select id from messages where conversation_id = $1 limit 1`, [cv.id]);
await q(`select file_report($1, 'message', $2, $3, 'harassment', null, '{}'::jsonb)`, [bob, mid.id, alice]);
ok((await q(`select 1 from mod_cases where target_type = 'message' and target_id = $1`, [mid.id])).length === 1, "messages can be reported");
await q(`select notify($1, 'message', 'message:x', $2, 'conversation', 'x', 'hey')`, [carol, alice]);
ok((await q(`select 1 from notifications where recipient_id = $1 and type = 'message'`, [carol])).length === 1, "message notifications allowed");

// teen refresh
ok(typeof (await q(`select refresh_teen_flags() as n`))[0].n === "number", "refresh_teen_flags runs");

console.log(`\n${failures === 0 ? "ALL PASSED" : failures + " FAILURE(S)"}`);
process.exit(failures ? 1 : 0);
