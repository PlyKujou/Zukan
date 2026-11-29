export const dynamic = "force-dynamic";

import { createClient } from "@/lib/supabase/server";
import { FeedView } from "@/components/social/FeedView";

export default async function TagPage({ params }: { params: Promise<{ tag: string }> }) {
  const tag = decodeURIComponent((await params).tag).replace(/^#/, "").toLowerCase().slice(0, 50);
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return (
    <div className="max-w-2xl mx-auto px-4 py-6 space-y-4">
      <div>
        <p className="eyebrow mb-1">Hashtag</p>
        <h1 className="text-2xl font-bold">#{tag}</h1>
      </div>
      <FeedView viewerId={user?.id ?? null} scope={`tab=tag&tag=${encodeURIComponent(tag)}`} showTabs={false} composer={false} surface="tag" emptyText={`No posts tagged #${tag} yet.`} />
    </div>
  );
}
