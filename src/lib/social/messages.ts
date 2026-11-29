import { badRequest, forbidden, must, mustRow, notFound } from "./http";
import { type Actor, assertCapability, checkContent, notify, rateLimit, relationship } from "./pipeline";
import { extractFacts } from "./text";
import { isOffPlatformAttempt } from "./safety";
import type { ProfileLite } from "./types";

// Direct messages. See supabase/migrations/010_direct_messages.sql for the rules.

const MAX_LEN = 2000;


interface PartyInfo { id: string; is_teen: boolean; account_state: string; dm_policy: string }

async function party(actor: Actor, userId: string): Promise<PartyInfo> {
  const [{ data: p }, { data: s }] = await Promise.all([
    actor.admin.from("profiles").select("id, is_teen, account_state").eq("id", userId).maybeSingle(),
    actor.admin.from("user_settings").select("dm_policy").eq("user_id", userId).maybeSingle(),
  ]);
  if (!p || p.account_state !== "active") throw notFound("That account");
  return { id: p.id, is_teen: p.is_teen, account_state: p.account_state, dm_policy: s?.dm_policy ?? "mutuals" };
}

/**
 * Can `actor` message `other`, and does it start as a request?
 * Throws a 403 with a user-facing reason when not allowed.
 */
async function hardRules(actor: Actor, other: PartyInfo) {
  const rel = await relationship(actor.admin, actor.id, other.id);
  if (rel.blocked) throw forbidden("You can't message this account.");
  const crossAge = actor.isTeen !== other.is_teen;
  if (crossAge && !rel.mutual) {
    throw forbidden(actor.isTeen
      ? "To keep you safe, you can only message adults you follow each other with."
      : "You can only message members under 18 if you follow each other.");
  }
  return { rel, crossAge };
}

/** Hard rules + the recipient's dm_policy (used when opening / re-opening a conversation). */
async function messagingAllowed(actor: Actor, other: PartyInfo): Promise<{ asRequest: boolean; crossAge: boolean }> {
  const { rel, crossAge } = await hardRules(actor, other);
  if (rel.mutual) return { asRequest: false, crossAge };
  switch (other.dm_policy) {
    case "none":
      throw forbidden("This person isn't accepting messages.");
    case "mutuals":
      throw forbidden("This person only accepts messages from people they follow back.");
    case "following":
      if (!rel.bFollowsA) throw forbidden("This person only accepts messages from people they follow.");
      return { asRequest: false, crossAge };
    default: // everyone
      if (rel.bFollowsA) return { asRequest: false, crossAge };
      if (actor.trustLevel < 1) throw forbidden("New accounts can message people who follow them. Message requests unlock after your first day and 5 list entries.");
      return { asRequest: true, crossAge };
  }
}

function directKey(a: string, b: string) {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

function profileLite(p: { id: string; username: string; display_name: string | null; avatar_url: string | null }): ProfileLite {
  return { id: p.id, username: p.username, displayName: p.display_name, avatarUrl: p.avatar_url };
}

// ─── Start / send ───────────────────────────────────────────────────────────

export async function startConversation(actor: Actor, toUserId: string, body: string) {
  if (toUserId === actor.id) throw badRequest("You can't message yourself.");
  assertCapability(actor, "dm");
  const other = await party(actor, toUserId);
  const { asRequest } = await messagingAllowed(actor, other);

  const key = directKey(actor.id, toUserId);
  const { data: existing } = await actor.admin.from("conversations").select("id").eq("direct_key", key).maybeSingle();
  if (existing) {
    const { data: theirs } = await actor.admin.from("conversation_members").select("state").eq("conversation_id", existing.id).eq("user_id", toUserId).maybeSingle();
    if (theirs?.state === "declined") throw forbidden("This person isn't accepting messages from you.");
    await actor.admin.from("conversation_members").upsert({ conversation_id: existing.id, user_id: actor.id, state: "active" }, { onConflict: "conversation_id,user_id" });
    if (theirs?.state === "left") {
      await actor.admin.from("conversation_members").update({ state: asRequest ? "request" : "active" }).eq("conversation_id", existing.id).eq("user_id", toUserId);
    }
    return sendMessage(actor, existing.id, body);
  }

  await rateLimit(actor, "dm_new");
  const conv = mustRow(await actor.admin.from("conversations").insert({ direct_key: key, created_by: actor.id }).select("id").single(), "create conversation");
  must(await actor.admin.from("conversation_members").insert([
    { conversation_id: conv.id, user_id: actor.id, state: "active", last_read_at: new Date().toISOString() },
    { conversation_id: conv.id, user_id: toUserId, state: asRequest ? "request" : "active" },
  ]), "add members");
  const res = await sendMessage(actor, conv.id, body);
  await grooming_volume_check(actor, other);
  return res;
}

export async function sendMessage(actor: Actor, conversationId: string, rawBody: string) {
  assertCapability(actor, "dm");
  const body = rawBody.trim();
  if (!body) throw badRequest("Write a message first.");
  if (body.length > MAX_LEN) throw badRequest(`Messages can be up to ${MAX_LEN} characters.`);
  await rateLimit(actor, "dm");

  const { data: members } = await actor.admin.from("conversation_members").select("user_id, state, muted").eq("conversation_id", conversationId);
  const mine = members?.find((m) => m.user_id === actor.id);
  const theirs = members?.find((m) => m.user_id !== actor.id);
  if (!mine || mine.state === "left" || mine.state === "declined" || !theirs) throw notFound("That conversation");
  if (theirs.state === "declined") throw forbidden("This person isn't accepting messages from you.");

  // Blocks and the under-18 floor are re-checked on every send (follows can
  // change mid-conversation). The recipient's dm_policy was applied when the
  // conversation was opened; accepting a request overrides it for this thread.
  const other = await party(actor, theirs.user_id);
  const { crossAge } = await hardRules(actor, other);

  // Replying to a request accepts it.
  if (mine.state === "request") {
    await actor.admin.from("conversation_members").update({ state: "active" }).eq("conversation_id", conversationId).eq("user_id", actor.id);
  }
  // Until a request is accepted, the sender gets one message.
  if (theirs.state === "request") {
    const { count } = await actor.admin.from("messages").select("id", { count: "exact", head: true })
      .eq("conversation_id", conversationId).eq("sender_id", actor.id);
    if ((count ?? 0) >= 1) throw forbidden("Wait for them to accept your message request before sending more.");
  }

  const facts = extractFacts(body);
  if (facts.links.length && (crossAge || actor.isTeen || other.is_teen)) {
    throw forbidden("Links can't be sent in conversations with members under 18.");
  }
  const verdict = await checkContent(actor, body);

  const flags: Record<string, unknown> = {};
  let state: "sent" | "pending_review" = verdict.state === "pending_review" ? "pending_review" : "sent";
  if (crossAge && isOffPlatformAttempt(body)) {
    state = "pending_review";
    flags.minor_safety = "off_platform_or_personal_info";
  }
  if (verdict.state === "pending_review") flags.content = verdict.signals;

  const msg = mustRow(await actor.admin.from("messages").insert({
    conversation_id: conversationId, sender_id: actor.id, body, state, flags,
  }).select("id, created_at, state").single(), "send message");
  const now = new Date().toISOString();
  await Promise.all([
    actor.admin.from("conversations").update({ last_message_at: now }).eq("id", conversationId),
    actor.admin.from("conversation_members").update({ last_read_at: now }).eq("conversation_id", conversationId).eq("user_id", actor.id),
  ]);

  if (state === "pending_review") {
    const minor = !!flags.minor_safety;
    await actor.admin.from("mod_cases").insert({
      target_type: "message", target_id: msg.id, target_owner_id: actor.id,
      priority: minor ? 0 : 2, top_reason: minor ? "minor_safety" : "spam",
      auto_signals: flags, report_count: 0,
      sla_due_at: new Date(Date.now() + (minor ? 1 : 72) * 3600_000).toISOString(),
    });
  } else if (!theirs.muted) {
    await notify(actor.admin, {
      recipient: theirs.user_id,
      type: theirs.state === "request" ? "message_request" : "message",
      groupKey: `message:${conversationId}`,
      actor: actor.id,
      subjectType: "conversation",
      subjectId: conversationId,
      preview: body.length > 80 ? body.slice(0, 79) + "…" : body,
    });
  }
  return { conversationId, message: { id: msg.id, body, createdAt: msg.created_at, state: msg.state, mine: true } };
}

/** An adult opening many new conversations with teens in a week → P0 case on the account. */
async function grooming_volume_check(actor: Actor, other: PartyInfo) {
  if (actor.isTeen || !other.is_teen) return;
  const since = new Date(Date.now() - 7 * 86400_000).toISOString();
  const { data: convs } = await actor.admin.from("conversations").select("id").eq("created_by", actor.id).gte("created_at", since);
  if (!convs || convs.length < 3) return;
  const { data: others } = await actor.admin.from("conversation_members").select("user_id, profiles:user_id(is_teen)")
    .in("conversation_id", convs.map((c) => c.id)).neq("user_id", actor.id);
  const teens = (others ?? []).filter((o) => (o.profiles as unknown as { is_teen: boolean } | null)?.is_teen).length;
  if (teens >= 3) {
    const { error } = await actor.admin.from("mod_cases").insert({
      target_type: "profile", target_id: actor.id, target_owner_id: actor.id, priority: 0, top_reason: "minor_safety",
      auto_signals: { pattern: "adult_initiating_many_teen_conversations", teen_conversations_7d: teens },
      report_count: 0, sla_due_at: new Date(Date.now() + 3600_000).toISOString(),
    });
    if (error && !error.message.includes("duplicate")) console.error("[dm] grooming case:", error.message);
  }
}

// ─── Read ───────────────────────────────────────────────────────────────────

export async function listConversations(actor: Actor) {
  const { data: mine } = await actor.db.from("conversation_members").select("conversation_id, state, last_read_at, muted")
    .eq("user_id", actor.id).in("state", ["active", "request"]);
  const ids = (mine ?? []).map((m) => m.conversation_id);
  if (!ids.length) return { inbox: [], requests: [] };
  const [{ data: convs }, { data: others }, { data: recent }] = await Promise.all([
    actor.db.from("conversations").select("id, last_message_at").in("id", ids).order("last_message_at", { ascending: false }),
    actor.db.from("conversation_members").select("conversation_id, user_id, profiles:user_id(id, username, display_name, avatar_url)").in("conversation_id", ids).neq("user_id", actor.id),
    actor.db.from("messages").select("conversation_id, sender_id, body, created_at, state").in("conversation_id", ids).order("created_at", { ascending: false }).limit(ids.length * 5),
  ]);
  const meMap = new Map((mine ?? []).map((m) => [m.conversation_id, m]));
  const otherMap = new Map((others ?? []).map((o) => [o.conversation_id, o.profiles as unknown as { id: string; username: string; display_name: string | null; avatar_url: string | null } | null]));
  const lastMap = new Map<string, { sender_id: string; body: string; created_at: string; state: string }>();
  for (const m of recent ?? []) if (!lastMap.has(m.conversation_id)) lastMap.set(m.conversation_id, m);

  const rows = (convs ?? []).map((c) => {
    const me = meMap.get(c.id)!;
    const other = otherMap.get(c.id);
    const last = lastMap.get(c.id);
    return {
      id: c.id,
      state: me.state,
      muted: me.muted,
      other: other ? profileLite(other) : null,
      lastMessage: last ? { body: last.state === "deleted" ? "Message unsent" : last.body, mine: last.sender_id === actor.id, at: last.created_at } : null,
      unread: !!last && last.sender_id !== actor.id && (!me.last_read_at || last.created_at > me.last_read_at),
      lastMessageAt: c.last_message_at,
    };
  }).filter((r) => r.other); // blocked users' profiles are hidden → drop the conversation
  return { inbox: rows.filter((r) => r.state === "active"), requests: rows.filter((r) => r.state === "request") };
}

export async function getConversation(actor: Actor, conversationId: string, before: string | null) {
  const { data: conv } = await actor.db.from("conversations").select("id").eq("id", conversationId).maybeSingle();
  if (!conv) throw notFound("That conversation");
  const { data: members } = await actor.db.from("conversation_members")
    .select("user_id, state, muted, profiles:user_id(id, username, display_name, avatar_url, is_teen)").eq("conversation_id", conversationId);
  const me = members?.find((m) => m.user_id === actor.id);
  const otherRow = members?.find((m) => m.user_id !== actor.id);
  const other = otherRow?.profiles as unknown as { id: string; username: string; display_name: string | null; avatar_url: string | null } | null;

  let q = actor.db.from("messages").select("id, sender_id, body, state, created_at").eq("conversation_id", conversationId)
    .order("created_at", { ascending: false }).limit(50);
  if (before) q = q.lt("created_at", before);
  const { data: msgs } = await q;
  await actor.admin.from("conversation_members").update({ last_read_at: new Date().toISOString() }).eq("conversation_id", conversationId).eq("user_id", actor.id);

  const theirPending = otherRow?.state === "request";
  const { count: mySent } = theirPending
    ? await actor.admin.from("messages").select("id", { count: "exact", head: true }).eq("conversation_id", conversationId).eq("sender_id", actor.id)
    : { count: 0 };

  return {
    id: conversationId,
    state: me?.state ?? "active",
    muted: me?.muted ?? false,
    other: other ? profileLite(other) : null,
    otherState: otherRow?.state ?? null,
    canSend: !!other && me?.state !== "declined" && otherRow?.state !== "declined" && !(theirPending && (mySent ?? 0) >= 1),
    // Shown in every conversation for under-18 members (no age is revealed about the other person).
    safetyNotice: actor.isTeen,
    messages: (msgs ?? []).reverse().map((m) => ({
      id: m.id,
      body: m.state === "deleted" ? "" : m.body,
      state: m.state,
      mine: m.sender_id === actor.id,
      createdAt: m.created_at,
    })),
    nextBefore: (msgs ?? []).length === 50 ? msgs![msgs!.length - 1].created_at : null,
  };
}

// ─── Manage ─────────────────────────────────────────────────────────────────

export async function conversationAction(actor: Actor, conversationId: string, action: "accept" | "decline" | "leave" | "mute" | "unmute") {
  const { data: me } = await actor.admin.from("conversation_members").select("state").eq("conversation_id", conversationId).eq("user_id", actor.id).maybeSingle();
  if (!me || me.state === "left") throw notFound("That conversation");
  const update =
    action === "accept" ? { state: "active" } :
    action === "decline" ? { state: "declined" } :
    action === "leave" ? { state: "left" } :
    { muted: action === "mute" };
  if ((action === "accept" || action === "decline") && me.state !== "request") throw badRequest("There's no request to respond to.");
  must(await actor.admin.from("conversation_members").update(update).eq("conversation_id", conversationId).eq("user_id", actor.id), "update conversation");
  return { ok: true };
}

export async function unsendMessage(actor: Actor, messageId: string) {
  const { data: m } = await actor.admin.from("messages").select("sender_id, state").eq("id", messageId).maybeSingle();
  if (!m || m.sender_id !== actor.id) throw notFound("That message");
  if (m.state === "removed") throw forbidden("This message was removed by a moderator.");
  // Body is kept server-side for 0 days: cleared immediately. (Reports already hold their own snapshot.)
  must(await actor.admin.from("messages").update({ state: "deleted", body: "" }).eq("id", messageId), "unsend");
}

/** Snapshot for a message report: the message plus surrounding context, visible to the reporter. */
export async function messageReportSnapshot(actor: Actor, messageId: string) {
  const { data: m } = await actor.db.from("messages").select("id, conversation_id, sender_id, body, created_at").eq("id", messageId).maybeSingle();
  if (!m) throw notFound("That message");
  const { data: context } = await actor.db.from("messages").select("sender_id, body, created_at")
    .eq("conversation_id", m.conversation_id).order("created_at", { ascending: false }).limit(20);
  return { owner: m.sender_id, snapshot: { message: m, context: (context ?? []).reverse() } };
}
