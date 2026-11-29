"use client";

import Link from "next/link";
import { Fragment, useState } from "react";
import type { Segment } from "@/lib/social/types";

/** Renders server-produced tokens as React elements — no HTML injection path. */
export function RichText({ segments }: { segments: Segment[] }) {
  return <>{segments.map((s, i) => <Seg key={i} s={s} />)}</>;
}

function Seg({ s }: { s: Segment }) {
  switch (s.t) {
    case "text":
      return <>{s.v}</>;
    case "br":
      return <br />;
    case "mention":
      return <Link href={`/profile/${encodeURIComponent(s.v)}`} className="font-medium hover:underline" style={{ color: "var(--accent)" }}>@{s.v}</Link>;
    case "tag":
      return <Link href={`/tag/${encodeURIComponent(s.v)}`} className="hover:underline" style={{ color: "var(--accent-2)" }}>#{s.v}</Link>;
    case "link": {
      let host = s.v;
      try { host = new URL(s.v).host; } catch { /* keep raw */ }
      return (
        <a href={s.v} target="_blank" rel="nofollow ugc noopener noreferrer" className="underline underline-offset-2 break-all" style={{ color: "var(--accent-2)" }} title={s.v}>
          {host}{s.v.length > host.length + 8 ? "/…" : ""}
        </a>
      );
    }
    case "spoiler":
      return <InlineSpoiler s={s} />;
  }
}

function InlineSpoiler({ s }: { s: Extract<Segment, { t: "spoiler" }> }) {
  const [shown, setShown] = useState(s.revealed);
  if (shown) {
    return (
      <span className="rounded px-0.5" style={{ backgroundColor: "var(--surface-2)" }}>
        {s.children.map((c, i) => <Fragment key={i}><Seg s={c} /></Fragment>)}
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); setShown(true); }}
      className="rounded px-1.5 text-xs font-medium align-baseline cursor-pointer"
      style={{ backgroundColor: "var(--surface-2)", color: "var(--text-muted)", border: "1px dashed var(--border)" }}
      aria-label={s.unit ? `Spoiler up to ${s.unit} — reveal` : "Spoiler — reveal"}
    >
      {s.unit ? `spoiler · ${s.unit}` : "spoiler"} — tap to reveal
    </button>
  );
}
