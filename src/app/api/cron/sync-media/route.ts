import { NextResponse } from "next/server";
import { refreshAnime, type MediaType } from "@/lib/media";
import { staleRows } from "@/lib/media/catalog";
import { getAdminClient } from "@/lib/supabase/admin";

// Keeps the media catalog filled and fresh. Run daily by Vercel Cron (vercel.json);
// can also be hit manually with the secret to speed up the initial backfill:
//   curl -H "Authorization: Bearer $CRON_SECRET" https://<site>/api/cron/sync-media
//
// 1. Backfill: titles users track (lists/reviews/recs) that the catalog lacks.
// 2. Refresh: catalog rows past their TTL, stalest first.
// Requests are paced so we stay polite to the upstream providers.

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const PACE_MS = 700;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const admin = getAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "SUPABASE_SERVICE_ROLE_KEY not set" }, { status: 500 });
  }

  const limit = Math.min(
    parseInt(new URL(request.url).searchParams.get("limit") ?? "60", 10) || 60,
    150
  );

  const { data: missing, error } = await admin.rpc("untracked_media", { lim: limit });
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  const stale = await staleRows(limit);

  const queue = [...(missing ?? []), ...stale] as { mal_id: number; media_type: MediaType }[];
  let ok = 0;
  let failed = 0;
  for (const item of queue) {
    if (await refreshAnime(item.mal_id, item.media_type)) ok++;
    else failed++;
    await sleep(PACE_MS);
  }

  return NextResponse.json({
    backfilled_candidates: missing?.length ?? 0,
    stale_candidates: stale.length,
    ok,
    failed,
  });
}
