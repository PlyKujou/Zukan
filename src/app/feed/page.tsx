export const dynamic = "force-dynamic";

import { createClient } from "@/lib/supabase/server";
import { FeedView } from "@/components/social/FeedView";
import { PeopleSuggestions } from "@/components/social/PeopleSuggestions";

export const metadata = { title: "Feed · Zukan" };

export default async function FeedPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  let defaultTab: "for_you" | "following" = "for_you";
  if (user) {
    const { data } = await supabase.from("user_settings").select("feed_default").eq("user_id", user.id).maybeSingle();
    if (data?.feed_default === "following") defaultTab = "following";
  }
  return (
    <div className="max-w-5xl mx-auto px-4 py-6 grid lg:grid-cols-[minmax(0,1fr)_280px] gap-6">
      <div className="min-w-0">
        <h1 className="sr-only">Feed</h1>
        <FeedView viewerId={user?.id ?? null} defaultTab={defaultTab} />
      </div>
      <aside className="hidden lg:block space-y-4">
        {user && <PeopleSuggestions />}
      </aside>
    </div>
  );
}
