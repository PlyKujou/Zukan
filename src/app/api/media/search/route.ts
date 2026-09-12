import { NextResponse } from "next/server";
import { searchAnime } from "@/lib/media";

// Text search over anime/manga, with provider fallback. Used by client-side
// pages (recommendations picker) that can't import the server media lib directly.
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const q = (searchParams.get("q") ?? "").trim();
  const page = parseInt(searchParams.get("page") ?? "1", 10) || 1;
  const type = searchParams.get("type") === "manga" ? "manga" : "anime";

  const empty = { data: [], pagination: { last_visible_page: 1 } };
  if (!q) return NextResponse.json(empty);

  const result = await searchAnime(q, page, type);
  if (!result) {
    return NextResponse.json({ ...empty, error: "unavailable" }, { status: 503 });
  }
  return NextResponse.json(result);
}
