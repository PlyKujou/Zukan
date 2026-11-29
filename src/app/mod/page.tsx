export const dynamic = "force-dynamic";

import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { ModConsole } from "@/components/social/ModConsole";

export const metadata = { title: "Moderation · Zukan", robots: { index: false } };

export default async function ModPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  // moderators table RLS only lets you read your own row
  const { data: mod } = await supabase.from("moderators").select("user_id").eq("user_id", user.id).maybeSingle();
  if (!mod) notFound();
  return (
    <div className="max-w-6xl mx-auto px-4 py-6 space-y-4">
      <div>
        <p className="eyebrow mb-1">Staff</p>
        <h1 className="text-2xl font-bold">Moderation queue</h1>
      </div>
      <ModConsole />
    </div>
  );
}
