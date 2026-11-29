import { must, notFound, route, readJson } from "@/lib/social/http";
import { notify, requireActor } from "@/lib/social/pipeline";
import { addToPlanToWatch } from "@/lib/lists/entries";
import { oneOf, uuid } from "@/lib/social/validate";

type Ctx = { params: Promise<{ id: string }> };

// PATCH /api/social/direct-recs/:id { action: "add" | "dismiss" }
// "add" puts the title on the recipient's Plan to Watch and thanks the sender.
export const PATCH = route<Ctx>(async (req, { params }) => {
  const actor = await requireActor({ needsAge: false });
  const id = uuid((await params).id, "id");
  const action = oneOf((await readJson(req)).action, "action", ["add", "dismiss"] as const);
  const { data: rec } = await actor.db.from("direct_recs").select("id, from_id, to_id, media_type, mal_id, title, image_url, state").eq("id", id).maybeSingle();
  if (!rec || rec.to_id !== actor.id) throw notFound("That recommendation");

  if (action === "add") {
    await addToPlanToWatch(actor.db, actor.id, { mediaType: rec.media_type, malId: rec.mal_id, title: rec.title, imageUrl: rec.image_url });
    if (rec.state !== "added") {
      await notify(actor.admin, { recipient: rec.from_id, type: "direct_rec_added", groupKey: `direct_rec_added:${rec.id}`, actor: actor.id, subjectType: "direct_rec", subjectId: rec.id, preview: rec.title });
    }
  }
  must(await actor.admin.from("direct_recs").update({ state: action === "add" ? "added" : "dismissed" }).eq("id", id), "update rec");
  return { state: action === "add" ? "added" : "dismissed" };
});
