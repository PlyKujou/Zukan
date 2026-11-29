// Shared view types for the social system (server → client contracts).

export const REACTIONS = ["like", "love", "laugh", "wow", "sad", "fire", "peak"] as const;
export type ReactionKind = (typeof REACTIONS)[number];

export const REPORT_REASONS = [
  "spam", "harassment", "hate", "sexual_content", "minor_safety", "self_harm",
  "violence", "untagged_spoiler", "impersonation", "illegal", "other",
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export type Audience = "public" | "followers" | "guild" | "mentioned";

export interface ProfileLite {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
}

export interface MediaLite {
  mediaType: "anime" | "manga";
  malId: number;
  title: string;
  imageUrl: string;
}

/** Safe rich-text tokens — rendered as React elements, never as HTML. */
export type Segment =
  | { t: "text"; v: string }
  | { t: "br" }
  | { t: "mention"; v: string }
  | { t: "tag"; v: string }
  | { t: "link"; v: string }
  | { t: "spoiler"; unit: number | null; revealed: boolean; children: Segment[] };

export interface PollView {
  question: string;
  multi: boolean;
  maxChoices: number;
  closesAt: string;
  closed: boolean;
  voterCount: number;
  showResults: boolean;
  viewerVotes: string[];
  options: { id: string; label: string; media: MediaLite | null; votes: number | null }[];
}

export interface SpoilerInfo {
  hidden: boolean;
  reason?: "progress" | "unwatched" | "hide_all";
  label?: string;          // "Spoilers: Frieren · ep 18"
  viewerProgress?: number; // where the viewer is
}

export type RankReason =
  | "following" | "guild" | "interest" | "compat" | "trending" | "follow_reply"
  | "watching" | "genre" | "popular";

export interface PostView {
  id: string;
  kind: string;
  author: ProfileLite;
  segments: Segment[];
  media: MediaLite[];
  poll?: PollView;
  quoted?: PostView | { unavailable: true };
  parentId: string | null;
  rootId: string | null;
  depth: number;
  guild?: { id: string; name: string; slug: string };
  audience: Audience;
  contentWarning: string | null;
  spoiler: SpoilerInfo;
  state: string;
  counts: { replies: number; thread: number; reactions: Partial<Record<ReactionKind, number>>; reactionTotal: number; reposts: number };
  viewer: {
    reaction: ReactionKind | null;
    bookmarked: boolean;
    canReply: boolean;
    isAuthor: boolean;
  };
  createdAt: string;
  editedAt: string | null;
  rank?: { reasons: RankReason[] };
}

export interface ThreadNode extends PostView {
  children: ThreadNode[];
}

export interface FeedPreferences {
  defaultTab: "for_you" | "following";
  mix: { following: number; interests: number; trending: number; guilds: number };
  genres: Record<string, -1 | 0 | 1>;
  mediaTypes: { anime: boolean; manga: boolean };
  showListActivity: boolean;
  showReposts: boolean;
  hideSeenPosts: boolean;
  personalized: boolean;
}

export const DEFAULT_FEED_PREFS: FeedPreferences = {
  defaultTab: "for_you",
  mix: { following: 50, interests: 50, trending: 50, guilds: 50 },
  genres: {},
  mediaTypes: { anime: true, manga: true },
  showListActivity: true,
  showReposts: true,
  hideSeenPosts: true,
  personalized: true,
};

export interface NotificationView {
  id: string;
  type: string;
  actors: ProfileLite[];
  actorCount: number;
  subjectType: string | null;
  subjectId: string | null;
  preview: string | null;
  read: boolean;
  updatedAt: string;
  href: string;
}
