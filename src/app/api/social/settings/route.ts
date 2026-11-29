import { must, route, readJson } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";
import { bool, oneOf } from "@/lib/social/validate";

const PROFILE_COLS = "profile_visibility, list_visibility, manual_follow_approval, discoverable, show_compat, is_teen";
const SETTINGS_COLS = "dm_policy, reply_policy, mention_policy, auto_share_list_activity, spoiler_mode, show_adult_media, sensitive_media_blur, notification_prefs";

async function load(actor: Awaited<ReturnType<typeof requireActor>>) {
  const [{ data: p }, { data: s }] = await Promise.all([
    actor.admin.from("profiles").select(PROFILE_COLS).eq("id", actor.id).single(),
    actor.admin.from("user_settings").select(SETTINGS_COLS).eq("user_id", actor.id).maybeSingle(),
  ]);
  return {
    isTeen: p?.is_teen ?? false,
    hasBirthDate: actor.hasBirthDate,
    privacy: {
      profileVisibility: p?.profile_visibility ?? "public",
      listVisibility: p?.list_visibility ?? "public",
      manualFollowApproval: p?.manual_follow_approval ?? false,
      discoverable: p?.discoverable ?? true,
      showCompat: p?.show_compat ?? true,
    },
    safety: {
      dmPolicy: s?.dm_policy ?? "mutuals",
      replyPolicy: s?.reply_policy ?? "everyone",
      mentionPolicy: s?.mention_policy ?? "everyone",
      showAdultMedia: s?.show_adult_media ?? false,
      sensitiveMediaBlur: s?.sensitive_media_blur ?? true,
    },
    content: {
      spoilerMode: s?.spoiler_mode ?? "progress",
      autoShareListActivity: s?.auto_share_list_activity ?? true,
    },
    notifications: (s?.notification_prefs ?? {}) as Record<string, { in_app?: boolean; email?: boolean }>,
  };
}

// GET /api/social/settings
export const GET = route(async () => load(await requireActor({ needsAge: false })));

// PATCH /api/social/settings { privacy?, safety?, content?, notifications? }
// Teen floors (adult media off, DMs mutuals-only) are enforced by a DB trigger
// regardless of what's sent here.
export const PATCH = route(async (req) => {
  const actor = await requireActor({ needsAge: false });
  const b = await readJson(req);
  const cur = await load(actor);
  const pv = (b.privacy ?? {}) as Record<string, unknown>;
  const sf = (b.safety ?? {}) as Record<string, unknown>;
  const ct = (b.content ?? {}) as Record<string, unknown>;

  const profileUpdate = {
    profile_visibility: oneOf(pv.profileVisibility, "profileVisibility", ["public", "followers", "private"] as const, cur.privacy.profileVisibility as "public"),
    list_visibility: oneOf(pv.listVisibility, "listVisibility", ["public", "followers", "only_me"] as const, cur.privacy.listVisibility as "public"),
    manual_follow_approval: bool(pv.manualFollowApproval, "manualFollowApproval", cur.privacy.manualFollowApproval),
    discoverable: bool(pv.discoverable, "discoverable", cur.privacy.discoverable),
    show_compat: bool(pv.showCompat, "showCompat", cur.privacy.showCompat),
  };
  const policies = ["everyone", "following", "mutuals"] as const;
  const notifIn = (b.notifications ?? cur.notifications) as Record<string, unknown>;
  const notification_prefs: Record<string, { in_app: boolean; email: boolean }> = {};
  for (const [type, v] of Object.entries(notifIn)) {
    if (!/^[a-z_]{2,30}$/.test(type) || !v || typeof v !== "object") continue;
    const o = v as Record<string, unknown>;
    // moderation notices can't be switched off
    if (type === "mod_action" || type === "report_outcome") continue;
    notification_prefs[type] = { in_app: bool(o.in_app, `${type}.in_app`, true), email: bool(o.email, `${type}.email`, false) };
  }
  const settingsUpdate = {
    dm_policy: oneOf(sf.dmPolicy, "dmPolicy", ["everyone", "following", "mutuals", "none"] as const, cur.safety.dmPolicy as "mutuals"),
    reply_policy: oneOf(sf.replyPolicy, "replyPolicy", policies, cur.safety.replyPolicy as "everyone"),
    mention_policy: oneOf(sf.mentionPolicy, "mentionPolicy", policies, cur.safety.mentionPolicy as "everyone"),
    show_adult_media: bool(sf.showAdultMedia, "showAdultMedia", cur.safety.showAdultMedia),
    sensitive_media_blur: bool(sf.sensitiveMediaBlur, "sensitiveMediaBlur", cur.safety.sensitiveMediaBlur),
    spoiler_mode: oneOf(ct.spoilerMode, "spoilerMode", ["progress", "hide_all", "show_all"] as const, cur.content.spoilerMode as "progress"),
    auto_share_list_activity: bool(ct.autoShareListActivity, "autoShareListActivity", cur.content.autoShareListActivity),
    notification_prefs,
  };
  if (settingsUpdate.show_adult_media && !actor.hasBirthDate) settingsUpdate.show_adult_media = false;

  must(await actor.admin.from("profiles").update(profileUpdate).eq("id", actor.id), "save privacy");
  must(await actor.admin.from("user_settings").upsert({ user_id: actor.id, ...settingsUpdate }, { onConflict: "user_id" }), "save settings");

  // Going public auto-accepts pending requests (they asked to follow a now-public account).
  if (profileUpdate.profile_visibility === "public" && !profileUpdate.manual_follow_approval) {
    await actor.admin.from("follows").update({ status: "accepted" }).eq("following_id", actor.id).eq("status", "pending");
  }
  return load(actor);
});
