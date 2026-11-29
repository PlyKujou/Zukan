"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

interface Props {
  targetUserId: string;
  isFollowing: boolean;
  currentUserId: string | null;
}

export function FollowButton({ targetUserId, isFollowing: initial, currentUserId }: Props) {
  const supabase = createClient();
  const router = useRouter();
  const [following, setFollowing] = useState(initial);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggle() {
    if (!currentUserId) { window.location.href = "/login"; return; }
    if (currentUserId === targetUserId) return;
    setLoading(true);
    setError(null);
    const { error: err } = following
      ? await supabase.from("follows").delete().eq("follower_id", currentUserId).eq("following_id", targetUserId)
      : await supabase.from("follows").insert({ follower_id: currentUserId, following_id: targetUserId });
    setLoading(false);
    // 23505 = already following (e.g. double-click or stale page) — treat as success
    if (err && err.code !== "23505") {
      setError("Couldn't update follow. Try again.");
      return;
    }
    setFollowing(!following);
    router.refresh();
  }

  return (
    <div className="flex items-center gap-3">
      <button
        onClick={toggle}
        disabled={loading}
        aria-pressed={following}
        className={following ? "btn btn-ghost" : "btn btn-primary"}
      >
        {loading ? "…" : following ? "Following" : "Follow"}
      </button>
      {error && <p className="text-xs" style={{ color: "var(--destructive)" }}>{error}</p>}
    </div>
  );
}
