import { must, route, readJson } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";
import { loadFeedPrefs } from "@/lib/social/feed";
import { DEFAULT_FEED_PREFS, type FeedPreferences } from "@/lib/social/types";
import { GENRES } from "@/lib/genres";
import { bool, int, oneOf } from "@/lib/social/validate";

// GET /api/social/feed/preferences
export const GET = route(async () => {
  const actor = await requireActor({ needsAge: false });
  return loadFeedPrefs(actor.db, actor.id);
});

// PUT /api/social/feed/preferences   (partial FeedPreferences)
// PUT /api/social/feed/preferences?reset=1  clears explicit steering (genre chips,
// show-less feedback); list-derived interests are kept.
export const PUT = route(async (req) => {
  const actor = await requireActor({ needsAge: false });
  if (new URL(req.url).searchParams.get("reset") === "1") {
    must(await actor.admin.from("feed_feedback").delete().eq("user_id", actor.id), "reset feedback");
    must(await actor.admin.from("user_settings").update({ feed_prefs: {} }).eq("user_id", actor.id), "reset prefs");
    return DEFAULT_FEED_PREFS;
  }
  const b = await readJson(req);
  const cur = await loadFeedPrefs(actor.db, actor.id);
  const mixIn = (b.mix ?? {}) as Record<string, unknown>;
  const genresIn = (b.genres ?? cur.genres) as Record<string, unknown>;
  const genres: FeedPreferences["genres"] = {};
  for (const [g, v] of Object.entries(genresIn)) {
    if (!(GENRES as readonly string[]).includes(g)) continue;
    const n = int(v, `genres.${g}`, { min: -1, max: 1 }) as -1 | 0 | 1;
    if (n !== 0) genres[g] = n;
  }
  const mt = (b.mediaTypes ?? {}) as Record<string, unknown>;
  const next: FeedPreferences = {
    defaultTab: oneOf(b.defaultTab, "defaultTab", ["for_you", "following"] as const, cur.defaultTab),
    mix: {
      following: int(mixIn.following ?? cur.mix.following, "mix.following", { min: 0, max: 100 })!,
      interests: int(mixIn.interests ?? cur.mix.interests, "mix.interests", { min: 0, max: 100 })!,
      trending: int(mixIn.trending ?? cur.mix.trending, "mix.trending", { min: 0, max: 100 })!,
      guilds: int(mixIn.guilds ?? cur.mix.guilds, "mix.guilds", { min: 0, max: 100 })!,
    },
    genres,
    mediaTypes: {
      anime: bool(mt.anime, "mediaTypes.anime", cur.mediaTypes.anime),
      manga: bool(mt.manga, "mediaTypes.manga", cur.mediaTypes.manga),
    },
    showListActivity: bool(b.showListActivity, "showListActivity", cur.showListActivity),
    showReposts: bool(b.showReposts, "showReposts", cur.showReposts),
    hideSeenPosts: bool(b.hideSeenPosts, "hideSeenPosts", cur.hideSeenPosts),
    personalized: bool(b.personalized, "personalized", cur.personalized),
  };
  const { defaultTab, ...stored } = next;
  must(await actor.admin.from("user_settings").update({ feed_prefs: stored, feed_default: defaultTab }).eq("user_id", actor.id), "save prefs");
  return next;
});
