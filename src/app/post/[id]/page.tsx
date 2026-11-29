export const dynamic = "force-dynamic";

import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { ThreadView } from "@/components/social/ThreadView";
import { isUuid } from "@/lib/social/validate";

export const metadata = { title: "Post · Zukan" };

export default async function PostPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return (
    <div className="max-w-2xl mx-auto px-4 py-6">
      <Link href="/feed" className="inline-flex items-center gap-1.5 text-sm mb-4 hover:underline" style={{ color: "var(--text-muted)" }}>
        <ArrowLeft size={14} /> Feed
      </Link>
      <ThreadView postId={id} viewerId={user?.id ?? null} />
    </div>
  );
}
