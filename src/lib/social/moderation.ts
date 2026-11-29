import { badRequest, forbidden, must, notFound } from "./http";
import { type Actor, notify } from "./pipeline";
import { int, oneOf, str } from "./validate";

export const MOD_ACTIONS = [
  "dismiss", "label_spoiler", "mark_sensitive", "limit_reach", "remove_content", "warn",
  "restrict", "suspend_temp", "suspend_perm", "escalate_legal", "restore",
] as const;
export type ModAction = (typeof MOD_ACTIONS)[number];

export function requireModerator(actor: Actor) {
  if (!actor.isModerator) throw forbidden("Moderators only.");
}

export async function queue(actor: Actor, status: string | null) {
  requireModerator(actor);
  const statuses = status === "closed" ? ["actioned", "dismissed"] : ["open", "in_review", "escalated"];
  const { data: cases } = await actor.admin.from("mod_cases")
    .select("id, target_type, target_id, target_owner_id, priority, status, report_count, top_reason, auto_signals, assignee_id, sla_due_at, created_at, resolved_at")
    .in("status", statuses).order("priority").order("sla_due_at").limit(100);
  const postIds = (cases ?? []).filter((c) => c.target_type === "post").map((c) => c.target_id);
  const messageIds = (cases ?? []).filter((c) => c.target_type === "message").map((c) => c.target_id);
  const ownerIds = [...new Set((cases ?? []).map((c) => c.target_owner_id).filter(Boolean))] as string[];
  const [{ data: posts }, { data: owners }, { data: msgs }] = await Promise.all([
    postIds.length ? actor.admin.from("posts").select("id, body, state").in("id", postIds) : Promise.resolve({ data: [] }),
    ownerIds.length ? actor.admin.from("profiles").select("id, username").in("id", ownerIds) : Promise.resolve({ data: [] }),
    messageIds.length ? actor.admin.from("messages").select("id, body, state").in("id", messageIds) : Promise.resolve({ data: [] }),
  ]);
  const msgMap = new Map((msgs ?? []).map((x: { id: string; body: string; state: string }) => [x.id, x]));
  const postMap = new Map((posts ?? []).map((p: { id: string; body: string; state: string }) => [p.id, p]));
  const ownerMap = new Map((owners ?? []).map((o: { id: string; username: string }) => [o.id, o.username]));
  return {
    items: (cases ?? []).map((c) => ({
      ...c,
      overdue: c.status !== "actioned" && c.status !== "dismissed" && new Date(c.sla_due_at) < new Date(),
      ownerUsername: c.target_owner_id ? ownerMap.get(c.target_owner_id) ?? null : null,
      preview: c.target_type === "post" ? (postMap.get(c.target_id)?.body ?? "").slice(0, 200)
        : c.target_type === "message" ? `[DM] ${(msgMap.get(c.target_id)?.body ?? "").slice(0, 190)}` : null,
      targetState: c.target_type === "post" ? postMap.get(c.target_id)?.state ?? "gone"
        : c.target_type === "message" ? msgMap.get(c.target_id)?.state ?? "gone" : null,
    })),
  };
}

export async function caseDetail(actor: Actor, caseId: string) {
  requireModerator(actor);
  const { data: c } = await actor.admin.from("mod_cases").select("*").eq("id", caseId).maybeSingle();
  if (!c) throw notFound("That case");
  const [{ data: reports }, { data: actions }, { data: history }, { data: owner }, { data: trust }, { data: post }] = await Promise.all([
    actor.admin.from("reports").select("id, reporter_id, reason, details, snapshot, created_at").eq("case_id", caseId).order("created_at"),
    actor.admin.from("mod_actions").select("id, moderator_id, action, reason_code, note, duration, created_at").eq("case_id", caseId).order("created_at"),
    c.target_owner_id
      ? actor.admin.from("mod_actions").select("id, action, reason_code, created_at").eq("target_user_id", c.target_owner_id).order("created_at", { ascending: false }).limit(20)
      : Promise.resolve({ data: [] }),
    c.target_owner_id
      ? actor.admin.from("profiles").select("id, username, display_name, account_state, is_teen, created_at").eq("id", c.target_owner_id).maybeSingle()
      : Promise.resolve({ data: null }),
    c.target_owner_id ? actor.admin.from("user_trust").select("*").eq("user_id", c.target_owner_id).maybeSingle() : Promise.resolve({ data: null }),
    c.target_type === "post" ? actor.admin.from("posts").select("id, body, state, kind, created_at, spoiler_mal_id, is_sensitive").eq("id", c.target_id).maybeSingle()
      : c.target_type === "message" ? actor.admin.from("messages").select("id, body, state, created_at, conversation_id").eq("id", c.target_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  if (c.status === "open") {
    await actor.admin.from("mod_cases").update({ status: "in_review", assignee_id: actor.id }).eq("id", caseId);
  }
  return { case: c, reports: reports ?? [], actions: actions ?? [], ownerHistory: history ?? [], owner, trust, currentPost: post };
}

export async function takeAction(actor: Actor, caseId: string, b: Record<string, unknown>) {
  requireModerator(actor);
  const action = oneOf(b.action, "action", MOD_ACTIONS);
  const reasonCode = str(b.reasonCode, "reasonCode", { min: 2, max: 50 });
  const note = str(b.note, "note", { max: 2000, optional: true });
  const hours = int(b.durationHours, "durationHours", { min: 1, max: 24 * 365, optional: true });

  const { data: c } = await actor.admin.from("mod_cases").select("*").eq("id", caseId).maybeSingle();
  if (!c) throw notFound("That case");
  if (c.target_owner_id === actor.id) throw forbidden("You can't moderate your own content.");
  const owner: string | null = c.target_owner_id;
  const isPost = c.target_type === "post";
  const isMessage = c.target_type === "message";
  const setMessage = (state: string, from?: string[]) => {
    let q = actor.admin.from("messages").update({ state }).eq("id", c.target_id);
    if (from) q = q.in("state", from);
    return q;
  };
  const until = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();

  switch (action) {
    case "dismiss":
      if (isPost) await actor.admin.from("posts").update({ state: "published" }).eq("id", c.target_id).eq("state", "pending_review");
      if (isMessage) await setMessage("sent", ["pending_review"]); // deliver a held message
      break;
    case "label_spoiler": {
      if (!isPost) throw badRequest("Only posts can be spoiler-labelled.");
      const { data: tag } = await actor.admin.from("post_media_tags").select("media_type, mal_id").eq("post_id", c.target_id).limit(1).maybeSingle();
      if (!tag) throw badRequest("This post has no tagged title to label.");
      await actor.admin.from("posts").update({ spoiler_media_type: tag.media_type, spoiler_mal_id: tag.mal_id, spoiler_unit: null }).eq("id", c.target_id);
      break;
    }
    case "mark_sensitive":
      if (isPost) await actor.admin.from("posts").update({ is_sensitive: true }).eq("id", c.target_id);
      break;
    case "limit_reach":
      if (isPost) await actor.admin.from("posts").update({ state: "limited" }).eq("id", c.target_id);
      break;
    case "remove_content":
      if (isMessage) await setMessage("removed");
      if (isPost) await actor.admin.from("posts").update({ state: "removed" }).eq("id", c.target_id);
      else if (c.target_type === "profile") await actor.admin.from("profiles").update({ bio: "", avatar_url: null, display_name: "" }).eq("id", c.target_id);
      else if (c.target_type === "collab_list") await actor.admin.from("collab_lists").update({ visibility: "members", description: "" }).eq("id", c.target_id);
      break;
    case "warn":
      break; // recorded as a strike via mod_actions; trust refresh counts it
    case "restrict":
      if (!owner) throw badRequest("No account to restrict.");
      await actor.admin.from("user_trust").upsert({ user_id: owner, restrictions: ["no_links", "reply_only"], restricted_until: until(hours ?? 24) }, { onConflict: "user_id" });
      break;
    case "suspend_temp":
      if (!owner) throw badRequest("No account to suspend.");
      if (isMessage) await setMessage("removed");
      await actor.admin.from("profiles").update({ account_state: "suspended" }).eq("id", owner);
      await actor.admin.from("user_trust").upsert({ user_id: owner, restrictions: ["suspended"], restricted_until: until(hours ?? 24 * 7) }, { onConflict: "user_id" });
      if (isPost) await actor.admin.from("posts").update({ state: "removed" }).eq("id", c.target_id);
      break;
    case "suspend_perm":
      if (!owner) throw badRequest("No account to suspend.");
      if (isMessage) await setMessage("removed");
      await actor.admin.from("profiles").update({ account_state: "suspended" }).eq("id", owner);
      if (isPost) await actor.admin.from("posts").update({ state: "removed" }).eq("id", c.target_id);
      break;
    case "escalate_legal":
      if (isPost) await actor.admin.from("posts").update({ state: "pending_review" }).eq("id", c.target_id);
      break;
    case "restore":
      if (isMessage) await setMessage("sent", ["removed", "pending_review"]);
      if (isPost) await actor.admin.from("posts").update({ state: "published" }).eq("id", c.target_id).in("state", ["removed", "limited", "pending_review"]);
      if (owner) {
        await actor.admin.from("profiles").update({ account_state: "active" }).eq("id", owner).eq("account_state", "suspended");
        await actor.admin.from("user_trust").update({ restrictions: [], restricted_until: null }).eq("user_id", owner);
      }
      break;
  }

  const row = must(await actor.admin.from("mod_actions").insert({
    case_id: caseId, moderator_id: actor.id, action, target_user_id: owner, reason_code: reasonCode, note: note ?? null,
    duration: hours ? `${hours} hours` : null,
  }).select("id").single(), "record action");

  const status = action === "dismiss" ? "dismissed" : action === "escalate_legal" ? "escalated" : "actioned";
  await actor.admin.from("mod_cases").update({ status, resolved_at: status === "escalated" ? null : new Date().toISOString() }).eq("id", caseId);
  if (status !== "escalated") {
    await actor.admin.from("reports").update({ outcome: status === "dismissed" ? "no_violation" : "actioned" }).eq("case_id", caseId);
    const { data: reporters } = await actor.admin.from("reports").select("reporter_id").eq("case_id", caseId);
    for (const r of reporters ?? []) {
      await notify(actor.admin, { recipient: r.reporter_id, type: "report_outcome", groupKey: `report_outcome:${caseId}`, actor: null, subjectType: "case", subjectId: caseId, preview: status === "dismissed" ? "We reviewed your report and found no violation." : "We took action on content you reported. Thank you." });
    }
  }
  if (owner && !["dismiss", "escalate_legal"].includes(action)) {
    await notify(actor.admin, { recipient: owner, type: "mod_action", groupKey: `mod_action:${row?.id}`, actor: null, subjectType: "mod_action", subjectId: row?.id, preview: `A moderator applied "${action.replace(/_/g, " ")}" (${reasonCode}). You can appeal from Settings → Privacy & safety.` });
  }
  if (owner) await actor.admin.rpc("refresh_user_trust", { uid: owner });
  return { status, actionId: row?.id };
}

export async function openAppeals(actor: Actor) {
  requireModerator(actor);
  const { data } = await actor.admin.from("appeals")
    .select("id, action_id, user_id, body, status, created_at, mod_actions(action, reason_code, note, moderator_id, case_id)")
    .eq("status", "open").order("created_at").limit(100);
  return { items: data ?? [] };
}

export async function decideAppeal(actor: Actor, appealId: string, decision: "upheld" | "overturned") {
  requireModerator(actor);
  const { data: appeal } = await actor.admin.from("appeals").select("id, status, action_id, user_id, mod_actions(moderator_id, case_id)").eq("id", appealId).maybeSingle();
  if (!appeal || appeal.status !== "open") throw notFound("That appeal");
  const original = appeal.mod_actions as unknown as { moderator_id: string | null; case_id: string | null } | null;
  if (original?.moderator_id === actor.id) throw forbidden("A different moderator must review this appeal.");
  must(await actor.admin.from("appeals").update({ status: decision, decided_by: actor.id, decided_at: new Date().toISOString() }).eq("id", appealId), "decide appeal");
  if (decision === "overturned" && original?.case_id) {
    await takeAction(actor, original.case_id, { action: "restore", reasonCode: "appeal_overturned" });
  } else {
    await notify(actor.admin, { recipient: appeal.user_id, type: "mod_action", groupKey: `appeal:${appealId}`, actor: null, subjectType: "appeal", subjectId: appealId, preview: "Your appeal was reviewed and the original decision stands." });
  }
  return { status: decision };
}
