export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { MessagesApp } from "@/components/social/Messages";
import { isUuid } from "@/lib/social/validate";

export const metadata = { title: "Messages · Zukan" };

export default async function MessagesPage({ searchParams }: { searchParams: Promise<{ c?: string; to?: string }> }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { c, to } = await searchParams;

  let newTo = null;
  if (to && isUuid(to) && to !== user.id) {
    const { data } = await supabase.from("profiles").select("id, username, display_name, avatar_url").eq("id", to).maybeSingle();
    if (data) newTo = { id: data.id, username: data.username, displayName: data.display_name, avatarUrl: data.avatar_url };
  }
  return (
    <div className="max-w-5xl mx-auto px-4 py-6">
      <h1 className="sr-only">Messages</h1>
      <MessagesApp viewerId={user.id} initialConversation={c && isUuid(c) ? c : null} newTo={newTo} />
    </div>
  );
}
