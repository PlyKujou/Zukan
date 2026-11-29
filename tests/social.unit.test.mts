import { test } from "node:test";
import assert from "node:assert/strict";
import { parseBody, extractFacts, previewText } from "../src/lib/social/text.ts";
import { spoilerState, buildProgressMap } from "../src/lib/social/spoilers.ts";
import { score, diversify, wilson } from "../src/lib/social/rank.ts";
import { DEFAULT_FEED_PREFS } from "../src/lib/social/types.ts";

test("parseBody tokens", () => {
  const s = parseBody("hey @kai. check https://x.com/a, #Frieren\nok email a@b.com C#");
  assert.deepEqual(s.map((x) => x.t), ["text", "mention", "text", "link", "text", "tag", "br", "text"]);
  assert.equal((s[1] as any).v, "kai");
  assert.equal((s[3] as any).v, "https://x.com/a");
  assert.equal((s[5] as any).v, "frieren");
});

test("no html injection possible", () => {
  const s = parseBody("<script>alert(1)</script>");
  assert.equal(s.length, 1);
  assert.equal(s[0].t, "text");
});

test("inline spoilers auto-reveal by progress", () => {
  const s = parseBody("a ||ep12: he dies|| b ||secret||", 12);
  const sp = s.filter((x) => x.t === "spoiler") as any[];
  assert.equal(sp[0].unit, 12);
  assert.equal(sp[0].revealed, true);
  assert.equal(sp[1].revealed, false);
  assert.equal(parseBody("||ep12: x||", 11).find((x) => x.t === "spoiler")!.t, "spoiler");
  assert.equal((parseBody("||ep12: x||", 11)[0] as any).revealed, false);
});

test("extractFacts + preview masks spoilers", () => {
  const f = extractFacts("@ab @AB #x ||ch40: y|| https://e.com");
  assert.deepEqual(f.mentions, ["ab"]);
  assert.equal(f.maxInlineUnit, 40);
  assert.equal(f.links.length, 1);
  assert.equal(previewText("wow ||he dies|| lol"), "wow [spoiler] lol");
});

test("spoilerState", () => {
  const post = { spoiler_media_type: "anime", spoiler_mal_id: 1, spoiler_unit: 18, has_inline_spoilers: false };
  const prog = (status: string, progress: number) => buildProgressMap([{ media_type: "anime", mal_id: 1, status, progress }]);
  assert.equal(spoilerState(post, { isAuthor: false, mode: "progress", progress: prog("watching", 12) }).hidden, true);
  assert.equal(spoilerState(post, { isAuthor: false, mode: "progress", progress: prog("watching", 18) }).hidden, false);
  assert.equal(spoilerState(post, { isAuthor: false, mode: "progress", progress: new Map() }).reason, "unwatched");
  assert.equal(spoilerState({ ...post, spoiler_unit: null }, { isAuthor: false, mode: "progress", progress: prog("watching", 999) }).hidden, true);
  assert.equal(spoilerState({ ...post, spoiler_unit: null }, { isAuthor: false, mode: "progress", progress: prog("completed", 0) }).hidden, false);
  assert.equal(spoilerState(post, { isAuthor: true, mode: "hide_all", progress: new Map() }).hidden, false);
  assert.equal(spoilerState(post, { isAuthor: false, mode: "show_all", progress: new Map() }).hidden, false);
  assert.equal(spoilerState(post, { isAuthor: false, mode: "hide_all", progress: prog("completed", 0) }).hidden, true);
  assert.match(spoilerState(post, { isAuthor: false, mode: "progress", progress: new Map(), mediaTitle: "Frieren" }).label!, /Frieren · ep 18/);
});

const sig = () => ({
  follows: new Set(["f1", "f2"]), mutuals: new Set(["f1"]), interactions: new Map([["f1", 5]]), compat: new Map(),
  genreVec: { Action: 0.8, Romance: 0.2 }, mediaAffinity: { "anime:1": 1.5 }, watching: new Set(["anime:2"]),
  progressedToday: new Set<string>(), showLessAuthors: new Map(), notInterestedMedia: new Set<string>(), prefs: DEFAULT_FEED_PREFS,
});
const cand = (o: any) => ({
  id: Math.random().toString(36), source: "following", authorId: "f1", createdAt: new Date().toISOString(), media: [], genres: [],
  reactionTotal: 0, replies: 0, bookmarks: 0, reposts: 0, impressions: 0, isPoll: false, isReplyToViewer: false,
  spoilerHidden: false, hasContentWarning: false, authorSpamScore: 0, authorTrust: 2, hasOpenCase: false, seenRecently: false, ...o,
});

test("ranking signals behave", () => {
  const v = sig();
  const fresh = score(cand({}), v).score;
  const old = score(cand({ createdAt: new Date(Date.now() - 36 * 3600_000).toISOString() }), v).score;
  assert.ok(fresh > old * 3, "freshness decays (2 half-lives)");
  assert.ok(score(cand({ media: ["anime:2"] }), v).score > fresh, "watching boosts");
  assert.ok(score(cand({ spoilerHidden: true }), v).score < fresh * 0.25, "spoiler-hidden down-ranked");
  assert.ok(score(cand({ authorId: "x", source: "trending", authorTrust: 0 }), v).score < fresh, "stranger low-trust lower");
  assert.ok(score(cand({ media: ["anime:2"] }), v).reasons.includes("watching"));
  const noPers = { ...v, prefs: { ...DEFAULT_FEED_PREFS, personalized: false } };
  assert.ok(score(cand({ media: ["anime:2"], genres: ["Action"] }), noPers).score <= score(cand({ media: ["anime:2"], genres: ["Action"] }), v).score);
  assert.ok(wilson(10, 10) > wilson(1, 1));
});

test("diversify caps consecutive authors", () => {
  const v = sig();
  const items = [...Array(10)].map(() => score(cand({ authorId: "f1" }), v)).concat([...Array(5)].map(() => score(cand({ authorId: "f2", createdAt: new Date(Date.now() - 20 * 3600_000).toISOString() }), v)));
  const out = diversify(items, v);
  for (let i = 2; i < 8; i++) {
    assert.ok(!(out[i].c.authorId === out[i - 1].c.authorId && out[i].c.authorId === out[i - 2].c.authorId) || out.slice(i).every((s) => s.c.authorId === "f1"), `no 3-in-a-row at ${i}`);
  }
});

import { keyBetween } from "../src/lib/social/fractional.ts";

test("fractional keys stay ordered under repeated inserts", () => {
  // append 200, prepend 50, and insert between neighbours 200 times
  const keys: string[] = [keyBetween(null, null)];
  for (let i = 0; i < 200; i++) keys.push(keyBetween(keys[keys.length - 1], null));
  for (let i = 0; i < 50; i++) keys.unshift(keyBetween(null, keys[0]));
  for (let i = 0; i < 200; i++) {
    const j = (i * 7) % (keys.length - 1);
    keys.splice(j + 1, 0, keyBetween(keys[j], keys[j + 1]));
  }
  for (let i = 1; i < keys.length; i++) assert.ok(keys[i - 1] < keys[i], `order at ${i}: ${keys[i - 1]} < ${keys[i]}`);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(Math.max(...keys.map((k) => k.length)) < 40, "keys stay short");
});

import { isOffPlatformAttempt } from "../src/lib/social/safety.ts";

test("adult-teen off-platform / personal-info attempts are caught", () => {
  for (const bad of [
    "add me on snap", "whats your discord", "text me at 555-123-4567", "what school do you go to?",
    "send me a pic", "this is our little secret", "email me kai@example.com", "hit me up on insta", "are you home alone",
  ]) assert.ok(isOffPlatformAttempt(bad), bad);
  for (const fine of [
    "did you finish frieren?", "episode 12 was peak", "what's your favorite arc", "I rated it 9/10", "the opening slaps",
  ]) assert.ok(!isOffPlatformAttempt(fine), fine);
});
