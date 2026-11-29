import { route, readJson } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";
import { createList, myLists } from "@/lib/social/collab";

// GET /api/social/collab-lists — lists I'm a member of (or invited to).
export const GET = route(async () => myLists(await requireActor({ needsAge: false })));

// POST /api/social/collab-lists { title, description?, kind?, visibility?, joinPolicy?, mediaFilter?, guildId? }
export const POST = route(async (req) => createList(await requireActor(), await readJson(req)));
