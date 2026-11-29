import { route } from "@/lib/social/http";
import { getViewer } from "@/lib/social/pipeline";

// GET /api/social/messages/unread → { count } (0 when logged out)
export const GET = route(async () => {
  const { id, db } = await getViewer();
  if (!id) return { count: 0 };
  const { data } = await db.rpc("my_unread_conversations");
  return { count: typeof data === "number" ? data : 0 };
});
