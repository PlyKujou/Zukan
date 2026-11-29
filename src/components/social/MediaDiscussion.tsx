"use client";

import { useEffect, useState } from "react";
import type { MediaLite } from "@/lib/social/types";
import { createClient } from "@/lib/supabase/client";
import { FeedView } from "./FeedView";

/**
 * Discussion tab on anime/manga pages: every post tagged with this title,
 * spoiler-filtered against the viewer's own progress. Client-side because the
 * detail page itself is statically cached.
 */
export function MediaDiscussion({ media }: { media: MediaLite }) {
  const [viewerId, setViewerId] = useState<string | null | undefined>(undefined);
  const [sort, setSort] = useState<"new" | "top">("new");

  useEffect(() => {
    createClient().auth.getUser().then(({ data }) => setViewerId(data.user?.id ?? null));
  }, []);

  return (
    <section className="mt-10 space-y-3" aria-labelledby="discussion-h">
      <div className="flex items-center gap-3">
        <h2 id="discussion-h" className="text-xl font-bold">Discussion</h2>
        <div className="ml-auto flex gap-1 text-xs" role="tablist">
          {(["new", "top"] as const).map((s) => (
            <button key={s} role="tab" aria-selected={sort === s} onClick={() => setSort(s)} className="px-2.5 py-1 rounded-lg font-medium cursor-pointer"
              style={{ backgroundColor: sort === s ? "var(--surface-2)" : "transparent", color: sort === s ? "var(--text)" : "var(--text-muted)" }}>
              {s === "new" ? "Newest" : "Top this month"}
            </button>
          ))}
        </div>
      </div>
      <p className="text-xs" style={{ color: "var(--text-muted)" }}>
        Spoilers past your progress on this title are hidden automatically.
      </p>
      {viewerId !== undefined && (
        <FeedView
          viewerId={viewerId}
          scope={`tab=media&mediaType=${media.mediaType}&malId=${media.malId}&sort=${sort}`}
          showTabs={false}
          composerMedia={media}
          surface="media"
          emptyText={`No posts about ${media.title} yet — be the first.`}
        />
      )}
    </section>
  );
}
