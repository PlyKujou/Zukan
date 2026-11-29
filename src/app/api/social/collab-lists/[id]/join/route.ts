import { route, readJson } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";
import { joinList } from "@/lib/social/collab";
import { str, uuid } from "@/lib/social/validate";

type Ctx = { params: Promise<{ id: string }> };

// POST …/join { token? } — accept an invite, join an open list, or use an invite link.
export const POST = route<Ctx>(async (req, { params }) => {
  const b = await readJson(req).catch(() => ({} as Record<string, unknown>));
  return joinList(await requireActor(), uuid((await params).id, "id"), str(b.token, "token", { max: 64, optional: true }) ?? null);
});
