import { route } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";
import { REASON_TEXT } from "@/lib/social/feed";
import type { RankReason } from "@/lib/social/types";
import { uuid } from "@/lib/social/validate";

type Ctx = { params: Promise<{ postId: string }> };

// GET /api/social/feed/why/:postId — plain-language ranking reasons from the
// viewer's most recent For You snapshots.
export const GET = route<Ctx>(async (_req, { params }) => {
  const actor = await requireActor({ needsAge: false });
  const postId = uuid((await params).postId, "postId");
  const { data } = await actor.admin.from("feed_snapshots").select("reasons").eq("user_id", actor.id)
    .order("created_at", { ascending: false }).limit(5);
  const codes = (data ?? []).map((s) => (s.reasons as Record<string, RankReason[]>)[postId]).find(Boolean) ?? [];
  return { reasons: codes.map((c) => ({ code: c, text: REASON_TEXT[c] })) };
});
