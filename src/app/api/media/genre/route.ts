import { NextResponse } from "next/server";
import { getAnimeByGenre } from "@/lib/media";

// Top-rated titles in a genre, paged. Backs the Discover swipe deck.
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const genre = (searchParams.get("genre") ?? "").trim();
  const page = parseInt(searchParams.get("page") ?? "1", 10) || 1;
  const limit = Math.min(parseInt(searchParams.get("limit") ?? "24", 10) || 24, 40);
  const type = searchParams.get("type") === "manga" ? "manga" : "anime";

  if (!genre) return NextResponse.json({ data: [] });

  const data = await getAnimeByGenre(genre, limit, type, page);
  return NextResponse.json({ data });
}
