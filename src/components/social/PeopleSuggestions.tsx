"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { ProfileLite } from "@/lib/social/types";
import { api } from "./api";

interface Suggestion { user: ProfileLite; compat: number | null; reason: string }

export function PeopleSuggestions() {
  const [items, setItems] = useState<Suggestion[] | null>(null);
  const [followed, setFollowed] = useState<Record<string, string>>({});

  useEffect(() => {
    api<{ items: Suggestion[] }>("/api/social/suggestions/people").then((r) => setItems(r.items.slice(0, 6))).catch(() => setItems([]));
  }, []);

  if (!items?.length) return null;

  async function follow(id: string) {
    try {
      const r = await api<{ status: string }>(`/api/social/follows/${id}`, { method: "POST" });
      setFollowed((f) => ({ ...f, [id]: r.status }));
    } catch { /* surfaced by api() for auth */ }
  }

  return (
    <section className="card p-4" aria-labelledby="ppl-title">
      <h2 id="ppl-title" className="eyebrow mb-3">Similar taste</h2>
      <ul className="space-y-3">
        {items.map((s) => (
          <li key={s.user.id} className="flex items-center gap-2.5">
            <Link href={`/profile/${encodeURIComponent(s.user.username)}`} className="shrink-0">
              {s.user.avatarUrl
                ? <Image src={s.user.avatarUrl} alt="" width={34} height={34} className="rounded-full object-cover" style={{ width: 34, height: 34 }} unoptimized />
                : <div className="w-[34px] h-[34px] rounded-full flex items-center justify-center text-sm font-bold" style={{ backgroundColor: "var(--surface-2)", color: "var(--accent)" }}>{s.user.username[0]?.toUpperCase()}</div>}
            </Link>
            <div className="flex-1 min-w-0">
              <Link href={`/profile/${encodeURIComponent(s.user.username)}`} className="text-sm font-semibold hover:underline truncate block">{s.user.displayName || s.user.username}</Link>
              <p className="text-xs truncate" style={{ color: "var(--text-muted)" }}>
                {s.compat !== null ? <span className="font-mono-nums" style={{ color: "var(--accent-2)" }}>{s.compat}% match · </span> : null}{s.reason}
              </p>
            </div>
            <button className={followed[s.user.id] ? "btn btn-ghost !py-1 !px-2.5 text-xs" : "btn btn-primary !py-1 !px-2.5 text-xs"} disabled={!!followed[s.user.id]} onClick={() => follow(s.user.id)}>
              {followed[s.user.id] === "pending" ? "Requested" : followed[s.user.id] ? "Following" : "Follow"}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
