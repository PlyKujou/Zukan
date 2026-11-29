import { NextResponse } from "next/server";
import { getTopAnime } from "@/lib/media";
import { createClient } from "@/lib/supabase/server";

// "Surprise me": redirect to a random title from our catalog, skipping anything
// already on the viewer's list. Optional ?type=manga and ?genre=Action.
// Link to it with a plain <a> (not next/link) so prefetching can't pin one pick.

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const type = url.searchParams.get("type") === "manga" ? "manga" : "anime";
  const genre = url.searchParams.get("genre") || null;

  let malId: number | null = null;
  try {
    const supabase = await createClient();
    const { data } = await supabase.rpc("random_media", { mtype: type, genre });
    if (typeof data === "number") malId = data;
  } catch {}

  // Catalog empty (or you've listed everything in it) — pick from a live top list.
  if (malId == null) {
    const top = await getTopAnime("bypopularity", 50, type).catch(() => []);
    if (top.length > 0) malId = top[Math.floor(Math.random() * top.length)].mal_id;
  }

  const dest = malId == null ? "/search" : `/${type}/${malId}`;
  return NextResponse.redirect(new URL(dest, url.origin));
}
