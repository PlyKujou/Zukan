import { route, readJson } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";
import { conversationAction, getConversation } from "@/lib/social/messages";
import { oneOf, uuid } from "@/lib/social/validate";

type Ctx = { params: Promise<{ id: string }> };

// GET /api/social/conversations/:id?before= — 50 messages, oldest first; marks read.
export const GET = route<Ctx>(async (req, { params }) =>
  getConversation(await requireActor({ needsAge: false }), uuid((await params).id, "id"), new URL(req.url).searchParams.get("before")));

// PATCH /api/social/conversations/:id { action: accept | decline | leave | mute | unmute }
export const PATCH = route<Ctx>(async (req, { params }) =>
  conversationAction(await requireActor({ needsAge: false }), uuid((await params).id, "id"),
    oneOf((await readJson(req)).action, "action", ["accept", "decline", "leave", "mute", "unmute"] as const)));
