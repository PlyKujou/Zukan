"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

/** Unseen-notification count; live via Supabase Realtime (RLS limits rows to the viewer). */
export function UnseenBadge() {
  const [count, setCount] = useState(0);

  useEffect(() => {
    const supabase = createClient();
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let cancelled = false;

    const refresh = async () => {
      const { count: c } = await supabase.from("notifications").select("id", { count: "exact", head: true }).is("seen_at", null);
      if (!cancelled) setCount(c ?? 0);
    };

    supabase.auth.getUser().then(({ data: { user } }) => {
      if (!user || cancelled) return;
      void refresh();
      channel = supabase.channel(`notif:${user.id}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "notifications", filter: `recipient_id=eq.${user.id}` }, () => void refresh())
        .subscribe();
    });
    const onSeen = () => setCount(0);
    window.addEventListener("zukan:notifications-seen", onSeen);
    return () => {
      cancelled = true;
      window.removeEventListener("zukan:notifications-seen", onSeen);
      if (channel) void supabase.removeChannel(channel);
    };
  }, []);

  if (!count) return null;
  return (
    <span className="relative ml-auto min-w-[1.25rem] h-5 px-1.5 rounded-full text-[0.68rem] font-bold font-mono-nums flex items-center justify-center"
      style={{ backgroundColor: "var(--accent)", color: "#140a06" }} aria-label={`${count} unseen notifications`}>
      {count > 99 ? "99+" : count}
    </span>
  );
}
