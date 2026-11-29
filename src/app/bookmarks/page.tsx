export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { FeedView } from "@/components/social/FeedView";

export const metadata = { title: "Saved · Zukan" };

export default async function BookmarksPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  return (
    <div className="max-w-2xl mx-auto px-4 py-6 space-y-4">
      <div>
        <p className="eyebrow mb-1">Only you can see these</p>
        <h1 className="text-2xl font-bold">Saved posts</h1>
      </div>
      <FeedView viewerId={user.id} scope="tab=bookmarks" showTabs={false} composer={false} emptyText="Tap the bookmark on any post to save it here." />
    </div>
  );
}
