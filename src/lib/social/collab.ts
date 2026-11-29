import { randomBytes } from "node:crypto";
import { ApiError, badRequest, forbidden, must, mustRow, notFound } from "./http";
import { type Actor, assertCapability, canReach, notify, rateLimit } from "./pipeline";
import { resolveMedia } from "./media";
import { keyBetween } from "./fractional";
import { progressFor } from "@/lib/lists/entries";
import type { ProfileLite } from "./types";
import { bool, int, mediaRef, oneOf, str, uuid } from "./validate";

export type CollabRole = "owner" | "editor" | "contributor" | "viewer";
const RANK: Record<CollabRole, number> = { viewer: 0, contributor: 1, editor: 2, owner: 3 };
const MAX_ITEMS = 500;
const MAX_MEMBERS = 50;

interface ListRow {
  id: string; owner_id: string; guild_id: string | null; title: string; description: string; kind: string;
  visibility: string; join_policy: string; invite_token: string | null; media_filter: string; created_at: string; updated_at: string;
}

async function roleOf(actor: Actor, listId: string): Promise<CollabRole | null> {
  const { data } = await actor.admin.from("collab_list_members").select("role, state").eq("list_id", listId).eq("user_id", actor.id).maybeSingle();
  return data?.state === "active" ? (data.role as CollabRole) : null;
}

async function requireRole(actor: Actor, listId: string, min: CollabRole): Promise<{ list: ListRow; role: CollabRole }> {
  const { data: list } = await actor.db.from("collab_lists").select("*").eq("id", listId).maybeSingle();
  if (!list) throw notFound("That list");
  const role = await roleOf(actor, listId);
  if (!role || RANK[role] < RANK[min]) {
    throw forbidden(min === "owner" ? "Only the list owner can do that." : "You don't have permission to do that on this list.");
  }
  return { list: list as ListRow, role };
}

async function event(actor: Actor, listId: string, type: string, payload: object) {
  await actor.admin.from("collab_list_events").insert({ list_id: listId, actor_id: actor.id, type, payload });
  await actor.admin.from("collab_lists").update({ updated_at: new Date().toISOString() }).eq("id", listId);
}

// ─── Lists ──────────────────────────────────────────────────────────────────

export async function createList(actor: Actor, b: Record<string, unknown>) {
  assertCapability(actor, "collab");
  await rateLimit(actor, "collab");
  const guildId = uuid(b.guildId, "guildId", true);
  if (guildId) {
    const { data: m } = await actor.admin.from("guild_members").select("role").eq("guild_id", guildId).eq("user_id", actor.id).maybeSingle();
    if (!m) throw forbidden("Join the guild first.");
  }
  const list = mustRow(await actor.admin.from("collab_lists").insert({
    owner_id: actor.id,
    guild_id: guildId ?? null,
    title: str(b.title, "title", { min: 1, max: 120 }),
    description: str(b.description ?? "", "description", { max: 2000 }) ?? "",
    kind: oneOf(b.kind, "kind", ["curated", "ranked", "watch_party", "backlog"] as const, "curated"),
    visibility: oneOf(b.visibility, "visibility", ["public", "followers", "members"] as const, "members"),
    join_policy: oneOf(b.joinPolicy, "joinPolicy", ["invite", "link", "open"] as const, "invite"),
    media_filter: oneOf(b.mediaFilter, "mediaFilter", ["anime", "manga", "any"] as const, "any"),
  }).select("id").single(), "create list");
  must(await actor.admin.from("collab_list_members").insert({ list_id: list.id, user_id: actor.id, role: "owner" }), "add owner");
  return { id: list.id };
}

export async function updateList(actor: Actor, listId: string, b: Record<string, unknown>) {
  const { list } = await requireRole(actor, listId, "owner");
  const update = {
    title: b.title !== undefined ? str(b.title, "title", { min: 1, max: 120 }) : list.title,
    description: b.description !== undefined ? (str(b.description, "description", { max: 2000 }) ?? "") : list.description,
    visibility: oneOf(b.visibility, "visibility", ["public", "followers", "members"] as const, list.visibility as "members"),
    join_policy: oneOf(b.joinPolicy, "joinPolicy", ["invite", "link", "open"] as const, list.join_policy as "invite"),
    invite_token: bool(b.rotateInvite, "rotateInvite", false) ? randomBytes(12).toString("base64url") : list.invite_token,
  };
  if (update.join_policy === "link" && !update.invite_token) update.invite_token = randomBytes(12).toString("base64url");
  must(await actor.admin.from("collab_lists").update(update).eq("id", listId), "update list");
  await event(actor, listId, "list.updated", {});
  return getList(actor, listId);
}

export async function deleteList(actor: Actor, listId: string) {
  await requireRole(actor, listId, "owner");
  must(await actor.admin.from("collab_lists").delete().eq("id", listId), "delete list");
}

export async function myLists(actor: Actor) {
  const { data: memberships } = await actor.db.from("collab_list_members").select("list_id, role, state").eq("user_id", actor.id);
  const ids = (memberships ?? []).map((m) => m.list_id);
  if (!ids.length) return { items: [] };
  const { data: lists } = await actor.db.from("collab_lists").select("id, title, kind, visibility, updated_at").in("id", ids).order("updated_at", { ascending: false });
  const { data: counts } = await actor.db.from("collab_list_items").select("list_id").in("list_id", ids).eq("state", "accepted");
  const countMap = new Map<string, number>();
  for (const c of counts ?? []) countMap.set(c.list_id, (countMap.get(c.list_id) ?? 0) + 1);
  const roleMap = new Map((memberships ?? []).map((m) => [m.list_id, m]));
  return {
    items: (lists ?? []).map((l) => ({
      ...l, itemCount: countMap.get(l.id) ?? 0, role: roleMap.get(l.id)?.role, invited: roleMap.get(l.id)?.state === "invited",
    })),
  };
}

export async function getList(actor: Actor | { id: string | null; db: Actor["db"]; admin?: Actor["admin"] }, listId: string) {
  const { data: list } = await actor.db.from("collab_lists").select("*").eq("id", listId).maybeSingle();
  if (!list) throw notFound("That list");
  const [{ data: members }, { data: items }, { data: myVotes }] = await Promise.all([
    actor.db.from("collab_list_members").select("user_id, role, state, profiles:user_id(id, username, display_name, avatar_url)").eq("list_id", listId),
    actor.db.from("collab_list_items").select("id, media_type, mal_id, title, image_url, episodes, added_by, position, note, state, target_unit, target_date, score, created_at").eq("list_id", listId),
    actor.id ? actor.db.from("collab_list_votes").select("item_id, value").eq("user_id", actor.id) : Promise.resolve({ data: [] }),
  ]);
  const memberViews = (members ?? []).map((m) => {
    const p = m.profiles as unknown as { id: string; username: string; display_name: string | null; avatar_url: string | null } | null;
    return { role: m.role as CollabRole, state: m.state, user: { id: m.user_id, username: p?.username ?? "", displayName: p?.display_name ?? null, avatarUrl: p?.avatar_url ?? null } as ProfileLite };
  });
  const me = memberViews.find((m) => m.user.id === actor.id);
  const voteMap = new Map((myVotes ?? []).map((v: { item_id: string; value: number }) => [v.item_id, v.value]));
  const sorted = (items ?? []).sort((a, b) =>
    list.kind === "ranked" ? b.score - a.score || (a.position < b.position ? -1 : 1) : a.position < b.position ? -1 : a.position > b.position ? 1 : 0);

  // Watch party: everyone's progress (each member's list visibility applies),
  // and the group spoiler line = the slowest active member's progress.
  let party: Record<string, { members: { userId: string; progress: number; status: string | null }[]; groupLine: number }> | undefined;
  if (list.kind === "watch_party" && sorted.length) {
    const active = memberViews.filter((m) => m.state === "active").map((m) => m.user.id);
    const rows = await progressFor(actor.db, active, [...new Set(sorted.map((i) => i.mal_id))]);
    party = {};
    for (const it of sorted) {
      const per = active.map((uid) => {
        const r = rows.find((x) => x.user_id === uid && x.mal_id === it.mal_id && x.media_type === it.media_type);
        return { userId: uid, progress: r ? (r.status === "completed" ? (it.episodes ?? r.progress ?? 0) : r.progress ?? 0) : 0, status: r?.status ?? null };
      });
      party[it.id] = { members: per, groupLine: per.length ? Math.min(...per.map((p) => p.progress)) : 0 };
    }
  }

  return {
    list: {
      id: list.id, title: list.title, description: list.description, kind: list.kind, visibility: list.visibility,
      joinPolicy: list.join_policy, mediaFilter: list.media_filter, ownerId: list.owner_id, guildId: list.guild_id,
      inviteToken: me?.role === "owner" || me?.role === "editor" ? list.invite_token : null, updatedAt: list.updated_at,
    },
    viewerRole: me?.state === "active" ? me.role : null,
    viewerInvited: me?.state === "invited",
    members: memberViews,
    items: sorted.map((i) => ({
      id: i.id, media: { mediaType: i.media_type, malId: i.mal_id, title: i.title, imageUrl: i.image_url },
      episodes: i.episodes, addedBy: i.added_by, note: i.note, state: i.state, targetUnit: i.target_unit, targetDate: i.target_date,
      score: i.score, viewerVote: voteMap.get(i.id) ?? 0, position: i.position,
    })),
    party,
  };
}

// ─── Items ──────────────────────────────────────────────────────────────────

export async function addItem(actor: Actor, listId: string, b: Record<string, unknown>) {
  const { list, role } = await requireRole(actor, listId, "contributor");
  await rateLimit(actor, "collab");
  const ref = mediaRef(b.media, "media");
  if (list.media_filter !== "any" && list.media_filter !== ref.mediaType) throw badRequest(`This list only takes ${list.media_filter}.`);
  const { count } = await actor.admin.from("collab_list_items").select("id", { count: "exact", head: true }).eq("list_id", listId);
  if ((count ?? 0) >= MAX_ITEMS) throw badRequest(`Lists can hold up to ${MAX_ITEMS} titles.`);
  const [m] = await resolveMedia([ref]);
  if (m.isAdult) {
    const { data: teens } = await actor.admin.from("collab_list_members").select("profiles:user_id(is_teen)").eq("list_id", listId);
    if (actor.isTeen || (teens ?? []).some((t) => (t.profiles as unknown as { is_teen: boolean } | null)?.is_teen)) {
      throw forbidden("That title can't be added to a list with members under 18.");
    }
  }
  const { data: last } = await actor.admin.from("collab_list_items").select("position").eq("list_id", listId)
    .order("position", { ascending: false }).limit(1);
  const position = keyBetween(last?.[0]?.position ?? null, null);
  const autoAccept = RANK[role] >= RANK.editor || list.kind === "ranked" || list.kind === "backlog";
  const note = str(b.note, "note", { max: 500, optional: true });
  const { data, error } = await actor.admin.from("collab_list_items").insert({
    list_id: listId, media_type: m.mediaType, mal_id: m.malId, title: m.title, image_url: m.imageUrl, episodes: m.episodes,
    added_by: actor.id, position, note: note ?? null, state: autoAccept ? "accepted" : "suggested",
  }).select("id").single();
  if (error?.message.includes("duplicate")) throw new ApiError(409, "already_on_list", "That title is already on this list.");
  if (error || !data) throw new ApiError(500, "db_error", "Couldn't add that. Please try again.");
  await event(actor, listId, autoAccept ? "item.added" : "item.suggested", { itemId: data.id, title: m.title });
  if (list.owner_id !== actor.id) {
    await notify(actor.admin, { recipient: list.owner_id, type: "collab_item", groupKey: `collab_item:${listId}`, actor: actor.id, subjectType: "collab_list", subjectId: listId, preview: m.title });
  }
  return { id: data.id, state: autoAccept ? "accepted" : "suggested" };
}

export async function updateItem(actor: Actor, listId: string, itemId: string, b: Record<string, unknown>) {
  const { list } = await requireRole(actor, listId, "editor");
  const update: Record<string, unknown> = {};
  if (b.afterItemId !== undefined || b.beforeItemId !== undefined) {
    // move: place between the given neighbours
    const after = b.afterItemId ? uuid(b.afterItemId, "afterItemId") : null;
    const before = b.beforeItemId ? uuid(b.beforeItemId, "beforeItemId") : null;
    const ids = [after, before].filter(Boolean) as string[];
    const { data: neighbours } = ids.length ? await actor.admin.from("collab_list_items").select("id, position").in("id", ids).eq("list_id", listId) : { data: [] };
    const pos = (id: string | null) => (id ? neighbours?.find((n) => n.id === id)?.position ?? null : null);
    try {
      update.position = keyBetween(pos(after), pos(before));
    } catch {
      throw badRequest("Couldn't place the item there — refresh and try again.");
    }
  }
  if (b.state !== undefined) update.state = oneOf(b.state, "state", ["accepted", "suggested"] as const);
  if (b.note !== undefined) update.note = str(b.note, "note", { max: 500, optional: true }) ?? null;
  if (list.kind === "watch_party") {
    if (b.targetUnit !== undefined) update.target_unit = b.targetUnit === null ? null : int(b.targetUnit, "targetUnit", { min: 1, max: 100000 });
    if (b.targetDate !== undefined) {
      if (b.targetDate !== null && (typeof b.targetDate !== "string" || Number.isNaN(Date.parse(b.targetDate)))) throw badRequest("targetDate must be a date.");
      update.target_date = b.targetDate;
    }
  }
  must(await actor.admin.from("collab_list_items").update(update).eq("id", itemId).eq("list_id", listId), "update item");
  await event(actor, listId, "item.updated", { itemId, fields: Object.keys(update) });
}

export async function removeItem(actor: Actor, listId: string, itemId: string) {
  const { data: item } = await actor.admin.from("collab_list_items").select("added_by, state").eq("id", itemId).eq("list_id", listId).maybeSingle();
  if (!item) throw notFound("That item");
  // contributors may withdraw their own suggestions; otherwise editor+
  const role = await roleOf(actor, listId);
  const own = item.added_by === actor.id && item.state === "suggested";
  if (!role || (!own && RANK[role] < RANK.editor)) throw forbidden("You don't have permission to remove that.");
  must(await actor.admin.from("collab_list_items").delete().eq("id", itemId), "remove item");
  await event(actor, listId, "item.removed", { itemId });
}

export async function voteItem(actor: Actor, listId: string, itemId: string, value: unknown) {
  await requireRole(actor, listId, "contributor");
  await rateLimit(actor, "vote");
  if (value === 0) {
    must(await actor.admin.from("collab_list_votes").delete().eq("item_id", itemId).eq("user_id", actor.id), "unvote");
  } else {
    if (value !== 1 && value !== -1) throw badRequest("value must be 1, 0 or -1.");
    const { data: item } = await actor.admin.from("collab_list_items").select("id").eq("id", itemId).eq("list_id", listId).maybeSingle();
    if (!item) throw notFound("That item");
    must(await actor.admin.from("collab_list_votes").upsert({ item_id: itemId, user_id: actor.id, value }, { onConflict: "item_id,user_id" }), "vote");
  }
  const { data } = await actor.admin.from("collab_list_items").select("score").eq("id", itemId).single();
  return { score: data?.score ?? 0, viewerVote: value };
}

// ─── Members ────────────────────────────────────────────────────────────────

export async function inviteMembers(actor: Actor, listId: string, userIds: string[]) {
  const { list } = await requireRole(actor, listId, "editor");
  await rateLimit(actor, "collab");
  const { count } = await actor.admin.from("collab_list_members").select("user_id", { count: "exact", head: true }).eq("list_id", listId);
  if ((count ?? 0) + userIds.length > MAX_MEMBERS) throw badRequest(`Lists can have up to ${MAX_MEMBERS} members.`);
  const results: { userId: string; invited: boolean }[] = [];
  for (const uid of userIds) {
    const { data: s } = await actor.admin.from("user_settings").select("dm_policy").eq("user_id", uid).maybeSingle();
    const ok = await canReach(actor, uid, (s?.dm_policy ?? "mutuals") as "mutuals");
    if (!ok) { results.push({ userId: uid, invited: false }); continue; }
    const { error } = await actor.admin.from("collab_list_members").insert({ list_id: listId, user_id: uid, role: "contributor", state: "invited" });
    if (!error) {
      await notify(actor.admin, { recipient: uid, type: "collab_invite", groupKey: `collab_invite:${listId}`, actor: actor.id, subjectType: "collab_list", subjectId: listId, preview: list.title });
    }
    results.push({ userId: uid, invited: !error });
  }
  await event(actor, listId, "members.invited", { count: results.filter((r) => r.invited).length });
  return { results };
}

/** Accept an invite, join an open list, or join via invite link token. */
export async function joinList(actor: Actor, listId: string, token: string | null) {
  assertCapability(actor, "collab");
  const { data: existing } = await actor.admin.from("collab_list_members").select("state").eq("list_id", listId).eq("user_id", actor.id).maybeSingle();
  if (existing?.state === "active") return { joined: true };
  const { data: list } = await actor.admin.from("collab_lists").select("id, owner_id, join_policy, invite_token").eq("id", listId).maybeSingle();
  if (!list) throw notFound("That list");
  const { data: blocked } = await actor.admin.from("blocks").select("blocker_id")
    .or(`and(blocker_id.eq.${actor.id},blocked_id.eq.${list.owner_id}),and(blocker_id.eq.${list.owner_id},blocked_id.eq.${actor.id})`);
  if (blocked?.length) throw notFound("That list");

  if (existing?.state === "invited") {
    must(await actor.admin.from("collab_list_members").update({ state: "active", joined_at: new Date().toISOString() }).eq("list_id", listId).eq("user_id", actor.id), "accept invite");
  } else {
    const viaLink = list.join_policy === "link" && token && list.invite_token && token === list.invite_token;
    const open = list.join_policy === "open" && (await actor.db.from("collab_lists").select("id").eq("id", listId).maybeSingle()).data;
    if (!viaLink && !open) throw forbidden("You need an invite to join this list.");
    const { count } = await actor.admin.from("collab_list_members").select("user_id", { count: "exact", head: true }).eq("list_id", listId);
    if ((count ?? 0) >= MAX_MEMBERS) throw badRequest("This list is full.");
    must(await actor.admin.from("collab_list_members").insert({ list_id: listId, user_id: actor.id, role: "contributor", state: "active" }), "join");
  }
  await event(actor, listId, "member.joined", { userId: actor.id });
  return { joined: true };
}

export async function setMemberRole(actor: Actor, listId: string, userId: string, role: unknown) {
  await requireRole(actor, listId, "owner");
  const r = oneOf(role, "role", ["editor", "contributor", "viewer"] as const);
  if (userId === actor.id) throw badRequest("Transfer ownership isn't supported yet.");
  must(await actor.admin.from("collab_list_members").update({ role: r }).eq("list_id", listId).eq("user_id", userId), "set role");
  await event(actor, listId, "member.role", { userId, role: r });
}

/** Remove a member (owner/editor) or leave (self). Owners can't leave — delete the list instead. */
export async function removeMember(actor: Actor, listId: string, userId: string) {
  if (userId === actor.id) {
    const role = await roleOf(actor, listId);
    if (role === "owner") throw badRequest("Owners can't leave their own list — delete it instead.");
  } else {
    const { role } = await requireRole(actor, listId, "editor");
    const { data: target } = await actor.admin.from("collab_list_members").select("role").eq("list_id", listId).eq("user_id", userId).maybeSingle();
    if (target && RANK[target.role as CollabRole] >= RANK[role]) throw forbidden("You can't remove someone with the same or higher role.");
  }
  must(await actor.admin.from("collab_list_members").delete().eq("list_id", listId).eq("user_id", userId), "remove member");
  await event(actor, listId, "member.removed", { userId });
}
