import type { Segment } from "./types";

// Post body syntax:
//   @username            mention
//   #tag                 hashtag
//   https://…            link
//   ||text||             inline spoiler (always collapsed until tapped)
//   ||ep12: text||       inline spoiler scoped to episode/chapter 12 of the
//   ||ch40: text||       post's spoiler media — auto-revealed once the viewer
//                        has reached that unit
//
// Bodies are stored as plain text and turned into Segment tokens at read time,
// which the client renders as React elements (no HTML strings anywhere).

const SPOILER_RE = /\|\|(?:(?:ep|ch|episode|chapter)\s*(\d{1,5})\s*:\s*)?([\s\S]+?)\|\|/gi;
const INLINE_RE = /(https?:\/\/[^\s<>"'`]+)|@([A-Za-z0-9_.]{2,30})|#([\p{L}\p{N}_]{1,50})|(\r?\n)/gu;
const TRAILING_PUNCT = /[.,!?;:)\]}'"]+$/;

function isWordChar(ch: string | undefined) {
  return !!ch && /[\p{L}\p{N}_]/u.test(ch);
}

function inline(text: string): Segment[] {
  const out: Segment[] = [];
  let last = 0;
  const push = (v: string) => {
    if (!v) return;
    const prev = out[out.length - 1];
    if (prev && prev.t === "text") prev.v += v;
    else out.push({ t: "text", v });
  };
  for (const m of text.matchAll(INLINE_RE)) {
    const i = m.index!;
    const before = text[i - 1];
    if (m[1]) {
      let url = m[1];
      const trail = url.match(TRAILING_PUNCT)?.[0] ?? "";
      url = url.slice(0, url.length - trail.length);
      push(text.slice(last, i));
      out.push({ t: "link", v: url });
      last = i + url.length;
    } else if (m[2] || m[3]) {
      if (isWordChar(before)) continue; // e.g. emails, "C#"
      push(text.slice(last, i));
      if (m[2]) {
        const name = m[2].replace(/\.+$/, ""); // "@kai." at sentence end → "kai"
        out.push({ t: "mention", v: name });
        last = i + 1 + name.length;
      } else {
        out.push({ t: "tag", v: m[3].toLowerCase() });
        last = i + m[0].length;
      }
    } else if (m[4]) {
      push(text.slice(last, i));
      out.push({ t: "br" });
      last = i + m[0].length;
    }
  }
  push(text.slice(last));
  return out;
}

/**
 * Tokenize a post body. `progress` is the viewer's progress on the post's
 * spoiler media (Infinity when completed, 0 when untracked); scoped inline
 * spoilers at or below it are pre-revealed.
 */
export function parseBody(body: string, progress = 0): Segment[] {
  const out: Segment[] = [];
  let last = 0;
  for (const m of body.matchAll(SPOILER_RE)) {
    out.push(...inline(body.slice(last, m.index)));
    const unit = m[1] ? Number(m[1]) : null;
    out.push({
      t: "spoiler",
      unit,
      revealed: unit !== null && progress >= unit,
      children: inline(m[2]),
    });
    last = m.index! + m[0].length;
  }
  out.push(...inline(body.slice(last)));
  return out;
}

export interface BodyFacts {
  mentions: string[];
  hashtags: string[];
  links: string[];
  hasInlineSpoilers: boolean;
  maxInlineUnit: number | null;
}

export function extractFacts(body: string): BodyFacts {
  const mentions = new Set<string>();
  const hashtags = new Set<string>();
  const links: string[] = [];
  let hasInlineSpoilers = false;
  let maxInlineUnit: number | null = null;
  const walk = (segs: Segment[]) => {
    for (const s of segs) {
      if (s.t === "mention") mentions.add(s.v.toLowerCase());
      else if (s.t === "tag") hashtags.add(s.v);
      else if (s.t === "link") links.push(s.v);
      else if (s.t === "spoiler") {
        hasInlineSpoilers = true;
        if (s.unit !== null) maxInlineUnit = Math.max(maxInlineUnit ?? 0, s.unit);
        walk(s.children);
      }
    }
  };
  walk(parseBody(body));
  return { mentions: [...mentions], hashtags: [...hashtags], links, hasInlineSpoilers, maxInlineUnit };
}

/** Plain-text preview with spoilers masked — for notifications and link cards. */
export function previewText(body: string, max = 120): string {
  const flat = body.replace(SPOILER_RE, "[spoiler]").replace(/\s+/g, " ").trim();
  return flat.length > max ? flat.slice(0, max - 1) + "…" : flat;
}

/** Normalized form for duplicate / spam comparison. */
export function normalizeForCompare(body: string): string {
  return body.toLowerCase().replace(/https?:\/\/\S+/g, "<url>").replace(/[^\p{L}\p{N}<>]+/gu, " ").trim();
}
