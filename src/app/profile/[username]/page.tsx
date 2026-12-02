export const dynamic = "force-dynamic";

import { createClient } from "@/lib/supabase/server";
import { notFound } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, Star, Trophy } from "lucide-react";
import { FavoriteAnimeSlots } from "@/components/FavoriteAnimeSlots";
import { CompatChip, FollowControl, MessageButton, ProfileSafetyMenu } from "@/components/social/ProfileSocial";
import { FeedView } from "@/components/social/FeedView";
import { Lock } from "lucide-react";
import { QuickStatusButton } from "@/components/QuickStatusButton";
import { IncrementEpisodeButton } from "@/components/IncrementEpisodeButton";
import { AchievementsPanel } from "@/components/AchievementsPanel";
import { computeAchievements } from "@/lib/achievements";

type ListStatus = "watching" | "completed" | "plan_to_watch" | "on_hold" | "dropped";

const STATUS_LABELS: Record<ListStatus, string> = {
  watching: "Watching",
  completed: "Completed",
  plan_to_watch: "Plan to Watch",
  on_hold: "On Hold",
  dropped: "Dropped",
};

const STATUS_ORDER: ListStatus[] = ["watching", "completed", "plan_to_watch", "on_hold", "dropped"];

type ProfileTab = "overview" | "achievements";

interface Props {
  params: Promise<{ username: string }>;
  searchParams: Promise<{ tab?: string }>;
}

export default async function PublicProfilePage({ params, searchParams }: Props) {
  const { username: rawUsername } = await params;
  const { tab: rawTab } = await searchParams;
  const tab: ProfileTab = rawTab === "achievements" ? "achievements" : "overview";
  const username = decodeURIComponent(rawUsername);
  const supabase = await createClient();

  const { data: { user: currentUser } } = await supabase.auth.getUser();

  let { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("id, username, display_name, bio, avatar_url, favorite_genres")
    .eq("username", username)
    .maybeSingle();

  // Retry once for transient DB issues
  if (!profile && !profileError) {
    const retry = await supabase
      .from("profiles")
      .select("id, username, display_name, bio, avatar_url, favorite_genres")
      .eq("username", username)
      .maybeSingle();
    profile = retry.data;
    profileError = retry.error;
  }

  if (profileError) throw new Error(profileError.message);
  if (!profile) notFound();

  // Newer columns are fetched separately so a missing column (migration not yet run)
  // degrades gracefully instead of 404ing the page or taking the other column down with it.
  const [{ data: profileFavorites }, { data: profileBanner }, { data: profilePrivacy }] = await Promise.all([
    supabase.from("profiles").select("favorite_anime").eq("id", profile.id).maybeSingle(),
    supabase.from("profiles").select("banner_url").eq("id", profile.id).maybeSingle(),
    supabase.from("profiles").select("profile_visibility").eq("id", profile.id).maybeSingle(),
  ]);

  const isOwner = currentUser?.id === profile.id;

  // Follow state (requests for private / approval-required accounts)
  const { data: myFollow } = currentUser && !isOwner
    ? await supabase.from("follows").select("status").eq("follower_id", currentUser.id).eq("following_id", profile.id).maybeSingle()
    : { data: null };
  const followStatus = (myFollow?.status ?? "none") as "none" | "pending" | "accepted";
  const visibility = (profilePrivacy?.profile_visibility as string | undefined) ?? "public";
  const canViewProfile = isOwner || visibility === "public" || followStatus === "accepted";

  if (!canViewProfile) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-16">
        <div className="card p-8 flex flex-col items-center text-center gap-3">
          <div className="w-20 h-20 rounded-full overflow-hidden" style={{ backgroundColor: "var(--surface-2)", border: "2px solid var(--border)" }}>
            {profile.avatar_url
              ? <Image src={profile.avatar_url} alt={profile.username} width={80} height={80} className="object-cover w-full h-full" />
              : <div className="w-full h-full flex items-center justify-center text-2xl font-bold" style={{ color: "var(--text-muted)" }}>{profile.username[0]?.toUpperCase()}</div>}
          </div>
          <h1 className="text-2xl font-bold">{profile.display_name || profile.username}</h1>
          <p className="text-sm font-mono-nums" style={{ color: "var(--text-muted)" }}>@{profile.username}</p>
          <p className="flex items-center gap-1.5 text-sm" style={{ color: "var(--text-muted)" }}><Lock size={14} /> This account is private. Follow to see their lists and posts.</p>
          <div className="flex items-center gap-2">
            <FollowControl targetUserId={profile.id} initial={followStatus} viewerId={currentUser?.id ?? null} />
            <ProfileSafetyMenu userId={profile.id} username={profile.username} viewerId={currentUser?.id ?? null} />
          </div>
        </div>
      </div>
    );
  }
  const favoriteAnime = ((profileFavorites?.favorite_anime ?? []) as { mal_id: number; title: string; image_url: string }[]);
  const bannerUrl = (profileBanner?.banner_url as string | null | undefined) ?? null;

  const [
    { data: entries },
    { data: reviews },
    { data: recs },
    { count: followerCount },
    { count: followingCount },
    { count: reviewCount },
    { count: recCount },
  ] = await Promise.all([
    supabase.from("list_entries").select("*").eq("user_id", profile.id).eq("media_type", "anime").order("updated_at", { ascending: false }),
    supabase.from("reviews").select("id, mal_id, anime_title, rating, body, created_at").eq("user_id", profile.id).eq("media_type", "anime").order("created_at", { ascending: false }).limit(5),
    supabase.from("recommendations").select("id, source_mal_id, source_title, source_image_url, target_mal_id, target_title, target_image_url, body, created_at").eq("user_id", profile.id).order("created_at", { ascending: false }).limit(5),
    supabase.from("follows").select("*", { count: "exact", head: true }).eq("following_id", profile.id).eq("status", "accepted"),
    supabase.from("follows").select("*", { count: "exact", head: true }).eq("follower_id", profile.id).eq("status", "accepted"),
    // Full counts for achievements — the lists above are capped at 5 for display
    supabase.from("reviews").select("id", { count: "exact", head: true }).eq("user_id", profile.id),
    supabase.from("recommendations").select("id", { count: "exact", head: true }).eq("user_id", profile.id),
  ]);

  const allEntries = entries ?? [];
  const total = allEntries.length;
  const completedCount = allEntries.filter((e) => e.status === "completed").length;
  const rated = allEntries.filter((e) => e.rating);
  const avgRating = rated.length > 0
    ? (rated.reduce((s, e) => s + e.rating, 0) / rated.length)
    : null;
  const avgRatingDisplay = avgRating ? avgRating.toFixed(1) : "—";

  const grouped = STATUS_ORDER.reduce((acc, s) => {
    acc[s] = allEntries.filter((e) => e.status === s);
    return acc;
  }, {} as Record<ListStatus, typeof allEntries>);

  const favorited = [...allEntries]
    .filter((e) => e.rating >= 8)
    .sort((a, b) => b.rating - a.rating)
    .slice(0, 6);

  const usedStatuses = STATUS_ORDER.filter((s) => grouped[s].length > 0).length;
  const achievements = computeAchievements({
    totalEntries: total,
    completed: completedCount,
    reviewCount: reviewCount ?? 0,
    recCount: recCount ?? 0,
    avgRating,
    ratedCount: rated.length,
    statusCount: usedStatuses,
    genreCount: (profile.favorite_genres ?? []).length,
  });

  const earnedAchievements = achievements.filter((a) => a.earned);
  const profileHref = `/profile/${encodeURIComponent(profile.username)}`;

  return (
    <div className="max-w-6xl mx-auto px-4 py-10">

      {/* ── Header: banner + identity ── */}
      <div className="card mb-6 relative overflow-hidden" style={{ padding: 0 }}>
        <div className="relative h-36 sm:h-48 w-full" style={{ backgroundColor: "var(--surface-2)" }}>
          {bannerUrl ? (
            <Image src={bannerUrl} alt="" fill priority className="object-cover" sizes="(max-width: 1152px) 100vw, 1152px" />
          ) : (
            <div
              className="absolute inset-0"
              style={{
                background:
                  "radial-gradient(120% 140% at 0% 0%, var(--accent-dim-border), transparent 60%), radial-gradient(100% 120% at 100% 100%, var(--accent-dim), transparent 60%), var(--surface-2)",
              }}
            />
          )}
          {/* Fade into the card so text below stays legible on bright banners */}
          <div className="absolute inset-x-0 bottom-0 h-16 pointer-events-none" style={{ background: "linear-gradient(to bottom, transparent, var(--surface))" }} />
        </div>

        <div className="px-6 pb-6 flex flex-col sm:flex-row items-start gap-5 -mt-10 sm:-mt-12 relative">
          <div
            className="w-20 h-20 sm:w-24 sm:h-24 rounded-full overflow-hidden shrink-0"
            style={{ backgroundColor: "var(--surface-2)", border: "4px solid var(--surface)", boxShadow: "0 0 0 1px var(--accent-dim-border)" }}
          >
            {profile.avatar_url ? (
              <Image src={profile.avatar_url} alt={profile.username} width={96} height={96} className="object-cover w-full h-full" />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-2xl font-bold" style={{ color: "var(--text-muted)" }}>
                {profile.username[0]?.toUpperCase()}
              </div>
            )}
          </div>
          <div className="flex-1 min-w-0 sm:pt-14">
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="text-3xl font-bold break-words">{profile.display_name || profile.username}</h1>
              {isOwner && (
                <Link href="/profile/edit" className="btn btn-ghost text-xs px-3 py-1">
                  Edit profile
                </Link>
              )}
              <Link href={`${profileHref}/watchlist`} className="btn btn-ghost text-xs px-3 py-1">
                Watchlist
                <ArrowRight size={11} strokeWidth={2.5} />
              </Link>
              {!isOwner && currentUser && <CompatChip userId={profile.id} />}
            </div>
            <p className="text-sm mb-1 font-mono-nums" style={{ color: "var(--text-muted)" }}>@{profile.username}</p>
            {profile.bio && <p className="text-sm mb-3 max-w-lg whitespace-pre-line">{profile.bio}</p>}
            {(profile.favorite_genres ?? []).length > 0 && (
              <div className="flex flex-wrap gap-1.5 mb-3">
                {(profile.favorite_genres as string[]).map((g) => (
                  <span key={g} className="text-[10px] px-2 py-0.5 rounded-full uppercase tracking-wider font-semibold" style={{ backgroundColor: "var(--accent-dim)", color: "var(--accent)", border: "1px solid var(--accent-dim-border)" }}>
                    {g}
                  </span>
                ))}
              </div>
            )}
            <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm font-mono-nums" style={{ color: "var(--text-muted)" }}>
              <span><strong style={{ color: "var(--text)" }}>{total}</strong> entries</span>
              <span><strong style={{ color: "var(--text)" }}>{completedCount}</strong> completed</span>
              <span>avg <strong style={{ color: "var(--text)" }}>{avgRatingDisplay}</strong></span>
              <span><strong style={{ color: "var(--text)" }}>{followerCount ?? 0}</strong> followers</span>
              <span><strong style={{ color: "var(--text)" }}>{followingCount ?? 0}</strong> following</span>
            </div>
            {!isOwner && (
              <div className="mt-3 flex items-center gap-2">
                <FollowControl targetUserId={profile.id} initial={followStatus} viewerId={currentUser?.id ?? null} />
                <MessageButton userId={profile.id} viewerId={currentUser?.id ?? null} />
                <ProfileSafetyMenu userId={profile.id} username={profile.username} viewerId={currentUser?.id ?? null} />
              </div>
            )}
            <FavoriteAnimeSlots favorites={favoriteAnime} isOwner={isOwner} profileId={profile.id} />
          </div>
        </div>
      </div>

      {/* ── Tabs ── */}
      <nav className="flex gap-1 mb-8 p-1 rounded-xl w-fit" style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)" }} aria-label="Profile sections">
        {([
          { key: "overview", label: "Overview", href: profileHref },
          { key: "achievements", label: `Achievements ${earnedAchievements.length}/${achievements.length}`, href: `${profileHref}?tab=achievements` },
        ] as const).map(({ key, label, href }) => (
          <Link
            key={key}
            href={href}
            scroll={false}
            aria-current={tab === key ? "page" : undefined}
            className="px-4 py-1.5 rounded-lg text-sm font-medium transition-colors"
            style={tab === key
              ? { backgroundColor: "var(--accent)", color: "var(--on-accent)" }
              : { color: "var(--text-muted)" }}
          >
            {label}
          </Link>
        ))}
      </nav>

      {tab === "achievements" ? (
        <AchievementsPanel achievements={achievements} isOwner={isOwner} />
      ) : (
      /* ── Two-column body ── */
      <div className="grid grid-cols-1 lg:grid-cols-[2fr_3fr] gap-8">

        {/* ── LEFT ── */}
        <div className="space-y-8">

          {/* Achievements preview */}
          <section>
            <div className="flex items-center justify-between mb-4">
              <h2 className="eyebrow">
                Achievements
                <span className="ml-2 font-mono-nums" style={{ letterSpacing: 0 }}>
                  {earnedAchievements.length}/{achievements.length}
                </span>
              </h2>
              <Link href={`${profileHref}?tab=achievements`} scroll={false} className="text-xs flex items-center gap-1 hover:underline" style={{ color: "var(--accent)" }}>
                View all <ArrowRight size={11} strokeWidth={2.5} />
              </Link>
            </div>
            {earnedAchievements.length === 0 ? (
              <p className="text-sm" style={{ color: "var(--text-muted)" }}>No achievements unlocked yet.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {earnedAchievements.map((a) => (
                  <span
                    key={a.id}
                    title={`${a.label}: ${a.desc}`}
                    className="w-10 h-10 rounded-lg flex items-center justify-center"
                    style={{ backgroundColor: "var(--accent-dim)", color: "var(--accent)", border: "1px solid var(--accent-dim-border)" }}
                  >
                    <a.icon size={17} strokeWidth={2} aria-label={a.label} />
                  </span>
                ))}
                {earnedAchievements.length < achievements.length && (
                  <Link
                    href={`${profileHref}?tab=achievements`}
                    scroll={false}
                    title="See locked achievements"
                    className="w-10 h-10 rounded-lg flex items-center justify-center"
                    style={{ backgroundColor: "var(--surface)", color: "var(--text-muted)", border: "1px dashed var(--border)" }}
                  >
                    <Trophy size={15} strokeWidth={2} />
                  </Link>
                )}
              </div>
            )}
          </section>

          {/* Favourited Anime */}
          <section>
            <h2 className="eyebrow mb-4">Favourited Anime</h2>
            {favorited.length === 0 ? (
              <p className="text-sm" style={{ color: "var(--text-muted)" }}>No highly-rated anime yet.</p>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                {favorited.map((entry) => (
                  <Link key={entry.id} href={`/anime/${entry.mal_id}`} className="group">
                    <div className="relative aspect-[2/3] rounded-lg overflow-hidden" style={{ border: "1px solid var(--border)" }}>
                      <Image src={entry.image_url} alt={entry.title} fill className="object-cover transition-transform duration-300 group-hover:scale-105" sizes="100px" />
                      <div className="absolute bottom-1 right-1 flex items-center gap-0.5 text-xs font-bold px-1 py-0.5 rounded font-mono-nums" style={{ backgroundColor: "rgba(11,9,8,0.8)", color: "var(--accent-2)" }}>
                        <Star size={9} fill="currentColor" strokeWidth={0} />
                        {entry.rating}
                      </div>
                    </div>
                    <p className="text-xs mt-1 line-clamp-1" style={{ color: "var(--text-muted)" }}>{entry.title}</p>
                  </Link>
                ))}
              </div>
            )}
          </section>

          {/* Reviews */}
          <section>
            <h2 className="eyebrow mb-4">Reviews</h2>
            {!reviews || reviews.length === 0 ? (
              <p className="text-sm" style={{ color: "var(--text-muted)" }}>No reviews yet.</p>
            ) : (
              <div className="space-y-3">
                {reviews.map((r) => (
                  <Link
                    key={r.id}
                    href={`/anime/${r.mal_id}`}
                    className="card card-hover block p-3"
                  >
                    <div className="flex items-center justify-between mb-1">
                      <p className="text-sm font-semibold truncate flex-1 mr-2">{r.anime_title}</p>
                      <span className="flex items-center gap-1 text-xs font-bold px-1.5 py-0.5 rounded shrink-0 font-mono-nums" style={{ backgroundColor: "var(--surface-2)", color: "var(--accent-2)" }}>
                        <Star size={10} fill="currentColor" strokeWidth={0} />
                        {r.rating}/10
                      </span>
                    </div>
                    <p className="text-xs line-clamp-2" style={{ color: "var(--text-muted)" }}>&ldquo;{r.body}&rdquo;</p>
                  </Link>
                ))}
              </div>
            )}
          </section>

          {/* Recommendations */}
          <section>
            <h2 className="eyebrow mb-4">Recommendations</h2>
            {!recs || recs.length === 0 ? (
              <p className="text-sm" style={{ color: "var(--text-muted)" }}>No recommendations yet.</p>
            ) : (
              <div className="space-y-3">
                {recs.map((rec) => (
                  <div key={rec.id} className="card p-3">
                    <div className="flex items-center gap-2 mb-2">
                      <Link href={`/anime/${rec.source_mal_id}`} className="flex items-center gap-1.5 group">
                        <div className="relative w-7 h-10 rounded overflow-hidden shrink-0">
                          <Image src={rec.source_image_url} alt={rec.source_title} fill className="object-cover" sizes="28px" />
                        </div>
                        <p className="text-xs line-clamp-1 group-hover:underline" style={{ color: "var(--text-muted)", maxWidth: 70 }}>{rec.source_title}</p>
                      </Link>
                      <ArrowRight size={14} strokeWidth={2.5} className="shrink-0" style={{ color: "var(--accent)" }} />
                      <Link href={`/anime/${rec.target_mal_id}`} className="flex items-center gap-1.5 group flex-1 min-w-0">
                        <div className="relative w-7 h-10 rounded overflow-hidden shrink-0">
                          <Image src={rec.target_image_url} alt={rec.target_title} fill className="object-cover" sizes="28px" />
                        </div>
                        <p className="text-xs font-semibold line-clamp-1 group-hover:underline">{rec.target_title}</p>
                      </Link>
                    </div>
                    <p className="text-xs line-clamp-2" style={{ color: "var(--text-muted)" }}>&ldquo;{rec.body}&rdquo;</p>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Posts */}
          <section>
            <h2 className="eyebrow mb-4">Posts</h2>
            <FeedView
              viewerId={currentUser?.id ?? null}
              scope={`tab=author&username=${encodeURIComponent(profile.username)}`}
              showTabs={false}
              composer={false}
              emptyText={isOwner ? "You haven't posted yet." : "No posts yet."}
            />
          </section>

        </div>

        {/* ── RIGHT: Anime lists ── */}
        <div>
          {STATUS_ORDER.map((status) => {
            const list = grouped[status] ?? [];
            return (
              <section key={status} className="mb-8">
                <h2 className="text-base font-semibold mb-3" style={{ color: "var(--accent)" }}>
                  {STATUS_LABELS[status]}
                  <span className="ml-2 text-sm font-normal font-mono-nums" style={{ color: "var(--text-muted)" }}>({list.length})</span>
                </h2>
                {list.length === 0 ? (
                  <p className="text-sm px-1" style={{ color: "var(--text-muted)" }}>Nothing here yet.</p>
                ) : (
                  <div className="space-y-2">
                    {list.map((entry) => (
                      <div key={entry.id} className="card relative flex items-center">
                        <Link
                          href={`/anime/${entry.mal_id}`}
                          className="flex items-center gap-3 p-3 flex-1 min-w-0 hover:opacity-90 transition-opacity"
                        >
                          <div className="relative w-10 h-14 shrink-0 rounded-lg overflow-hidden">
                            <Image src={entry.image_url} alt={entry.title} fill className="object-cover" sizes="40px" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="font-medium truncate text-sm">{entry.title}</p>
                            {entry.episodes && (
                              <p className="text-xs mt-0.5 font-mono-nums" style={{ color: "var(--text-muted)" }}>
                                {entry.status === "completed" ? entry.episodes : entry.progress}/{entry.episodes} eps
                              </p>
                            )}
                          </div>
                          {entry.rating && (
                            <span className="flex items-center gap-1 text-xs font-bold px-1.5 py-0.5 rounded shrink-0 font-mono-nums" style={{ backgroundColor: "var(--surface-2)", color: "var(--accent-2)" }}>
                              <Star size={10} fill="currentColor" strokeWidth={0} />
                              {entry.rating}
                            </span>
                          )}
                        </Link>
                        {isOwner && (
                          <div className="pr-3 flex items-center gap-2">
                            {entry.status === "watching" && (
                              <IncrementEpisodeButton
                                entryId={entry.id}
                                malId={entry.mal_id}
                                userId={profile.id}
                                initialProgress={entry.progress}
                                episodes={entry.episodes}
                              />
                            )}
                            <QuickStatusButton malId={entry.mal_id} userId={profile.id} currentStatus={entry.status} episodes={entry.episodes} variant="dot" />
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>

      </div>
      )}
    </div>
  );
}
