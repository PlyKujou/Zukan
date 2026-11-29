import { NextResponse } from "next/server";
import { getAdminClient } from "@/lib/supabase/admin";

// Daily social maintenance (vercel.json crons). Can be hit manually:
//   curl -H "Authorization: Bearer $CRON_SECRET" https://<site>/api/cron/social
//
// 1. Age: flip is_teen off on 18th birthdays
// 2. Trust levels + expired restrictions; lift finished temporary suspensions
// 3. Interest profiles for users whose lists changed
// 4. Poll-closed notifications
// 5. Prune feed snapshots / impressions / old read notifications

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const admin = getAdminClient();
  if (!admin) return NextResponse.json({ error: "SUPABASE_SERVICE_ROLE_KEY not set" }, { status: 500 });

  const out: Record<string, unknown> = {};
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try { out[name] = await fn(); } catch (e) { out[name] = { error: String(e) }; console.error(`[cron/social] ${name}:`, e); }
  };
  const now = new Date().toISOString();

  await step("teenFlags", async () => (await admin.rpc("refresh_teen_flags")).data);

  await step("suspensionsLifted", async () => {
    const { data } = await admin.from("user_trust").select("user_id").contains("restrictions", ["suspended"]).lt("restricted_until", now);
    for (const r of data ?? []) {
      await admin.from("profiles").update({ account_state: "active" }).eq("id", r.user_id).eq("account_state", "suspended");
      await admin.from("user_trust").update({ restrictions: [], restricted_until: null }).eq("user_id", r.user_id);
    }
    return data?.length ?? 0;
  });

  await step("trust", async () => (await admin.rpc("refresh_all_trust")).data);
  await step("interestProfiles", async () => (await admin.rpc("refresh_stale_interest_profiles", { max_rows: 1000 })).data);

  await step("pollsClosed", async () => {
    const { data: polls } = await admin.from("polls").select("post_id, question, posts(author_id)").lt("closes_at", now).eq("closed_notified", false).limit(200);
    for (const p of polls ?? []) {
      const author = (p.posts as unknown as { author_id: string } | null)?.author_id;
      const { data: voters } = await admin.from("poll_votes").select("user_id").eq("post_id", p.post_id);
      const recipients = new Set([author, ...(voters ?? []).map((v) => v.user_id)].filter(Boolean) as string[]);
      for (const r of recipients) {
        await admin.rpc("notify", {
          p_recipient: r, p_type: "poll_closed", p_group_key: `poll_closed:${p.post_id}`, p_actor: null,
          p_subject_type: "post", p_subject_id: p.post_id, p_preview: p.question,
        });
      }
      await admin.from("polls").update({ closed_notified: true }).eq("post_id", p.post_id);
    }
    return polls?.length ?? 0;
  });

  await step("pruned", async () => {
    const day = new Date(Date.now() - 86400_000).toISOString();
    const month = new Date(Date.now() - 30 * 86400_000).toISOString();
    const quarter = new Date(Date.now() - 90 * 86400_000).toISOString();
    await admin.from("feed_snapshots").delete().lt("created_at", day);
    await admin.from("feed_impressions").delete().lt("created_at", month);
    await admin.from("notifications").delete().lt("updated_at", quarter).not("read_at", "is", null);
    await admin.from("rate_limits").delete().lt("updated_at", month);
    return true;
  });

  return NextResponse.json({ ok: true, ...out });
}
