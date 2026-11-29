export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { CollabIndex } from "@/components/social/CollabLists";

export const metadata = { title: "Collaborative lists · Zukan" };

export default async function CollabListsPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  return (
    <div className="max-w-3xl mx-auto px-4 py-6 space-y-5">
      <div>
        <p className="eyebrow mb-1">Together</p>
        <h1 className="text-2xl font-bold">Collaborative lists</h1>
        <p className="text-sm mt-1" style={{ color: "var(--text-muted)" }}>Curate with friends, rank by vote, or run a watch party with a shared spoiler line.</p>
      </div>
      <CollabIndex />
    </div>
  );
}
