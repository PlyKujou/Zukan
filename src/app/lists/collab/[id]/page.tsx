export const dynamic = "force-dynamic";

import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { CollabDetail } from "@/components/social/CollabLists";
import { isUuid } from "@/lib/social/validate";

export default async function CollabListPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ token?: string }> }) {
  const { id } = await params;
  const { token } = await searchParams;
  if (!isUuid(id)) notFound();
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return (
    <div className="max-w-3xl mx-auto px-4 py-6 space-y-4">
      <Link href="/lists/collab" className="inline-flex items-center gap-1.5 text-sm hover:underline" style={{ color: "var(--text-muted)" }}><ArrowLeft size={14} /> Collaborative lists</Link>
      <CollabDetail listId={id} viewerId={user?.id ?? null} token={token?.slice(0, 64) ?? null} />
    </div>
  );
}
