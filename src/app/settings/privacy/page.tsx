export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { SocialSettings } from "@/components/social/SocialSettings";
import { SettingsNav } from "@/components/SettingsNav";

export const metadata = { title: "Privacy & safety · Zukan" };

export default async function PrivacySettingsPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  return (
    <div className="max-w-2xl mx-auto px-4 py-6 space-y-5">
      <div>
        <p className="eyebrow mb-1">Settings</p>
        <h1 className="text-2xl font-bold">Feed, privacy & safety</h1>
      </div>
      <SettingsNav active="privacy" />
      <nav className="flex flex-wrap gap-1.5 text-xs" aria-label="Sections">
        {[["feed", "Feed"], ["privacy", "Privacy"], ["safety", "Safety"], ["spoilers", "Spoilers"], ["requests", "Requests"], ["blocked", "Blocked & muted"], ["moderation", "Moderation"]].map(([id, label]) => (
          <a key={id} href={`#${id}`} className="px-2.5 py-1 rounded-full hover:underline" style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }}>{label}</a>
        ))}
      </nav>
      <SocialSettings />
    </div>
  );
}
