"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { CornerDownRight, LoaderCircle } from "lucide-react";
import type { ThreadNode } from "@/lib/social/types";
import { api } from "./api";
import { Composer } from "./Composer";
import { PostCard } from "./PostCard";

const MAX_INLINE_DEPTH = 3;

export function ThreadView({ postId, viewerId }: { postId: string; viewerId: string | null }) {
  const [root, setRoot] = useState<ThreadNode | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [sort, setSort] = useState<"top" | "new" | "oldest">("top");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api<{ root: ThreadNode; focusId: string }>(`/api/social/posts/${postId}?sort=${sort}`);
      setRoot(res.root);
      setFocusId(res.focusId);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load this thread.");
    }
  }, [postId, sort]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (focusId && focusId !== root?.id) document.getElementById(`node-${focusId}`)?.scrollIntoView({ block: "center" });
  }, [focusId, root?.id]);

  if (error) return <div className="card p-6 text-sm" style={{ color: "var(--text-muted)" }}>{error}</div>;
  if (!root) return <div className="flex justify-center py-10"><LoaderCircle className="animate-spin" style={{ color: "var(--text-muted)" }} /></div>;

  return (
    <div className="space-y-4">
      <PostCard post={root} viewerId={viewerId} />
      {root.viewer.canReply && <Composer viewerId={viewerId} parentId={root.id} onPosted={() => load()} placeholder="Add to the conversation…" />}
      {!root.viewer.canReply && viewerId && root.state === "published" && (
        <p className="text-xs" style={{ color: "var(--text-muted)" }}>The author limited who can reply.</p>
      )}
      <div className="flex items-center gap-2">
        <p className="eyebrow">{root.counts.thread} repl{root.counts.thread === 1 ? "y" : "ies"}</p>
        <select value={sort} onChange={(e) => setSort(e.target.value as "top")} className="ml-auto text-xs rounded-lg px-2 py-1" style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }} aria-label="Sort replies">
          <option value="top">Top</option>
          <option value="new">Newest</option>
          <option value="oldest">Oldest</option>
        </select>
      </div>
      <div className="space-y-3">
        {root.children.map((c) => <Node key={c.id} node={c} viewerId={viewerId} depth={1} focusId={focusId} onChanged={load} />)}
      </div>
    </div>
  );
}

function countDesc(n: ThreadNode): number {
  return n.children.reduce((s, c) => s + 1 + countDesc(c), 0);
}

function Node({ node, viewerId, depth, focusId, onChanged }: { node: ThreadNode; viewerId: string | null; depth: number; focusId: string | null; onChanged: () => void }) {
  const [replying, setReplying] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const focused = node.id === focusId;

  return (
    <div id={`node-${node.id}`} className="relative">
      <div style={focused ? { boxShadow: "0 0 0 2px var(--accent-dim-border)", borderRadius: 14 } : undefined}>
        <PostCard post={node} viewerId={viewerId} compact onReply={() => setReplying(true)} />
      </div>
      {replying && (
        <div className="mt-2 ml-4">
          <Composer viewerId={viewerId} parentId={node.id} autoFocus placeholder={`Reply to @${node.author.username}…`} onCancel={() => setReplying(false)} onPosted={() => { setReplying(false); onChanged(); }} />
        </div>
      )}
      {node.children.length > 0 && (
        depth >= MAX_INLINE_DEPTH ? (
          <Link href={`/post/${node.children[0].id}`} className="mt-2 ml-4 inline-flex items-center gap-1.5 text-xs hover:underline" style={{ color: "var(--accent)" }}>
            <CornerDownRight size={13} /> Continue thread ({countDesc(node)} more)
          </Link>
        ) : (
          <div className="mt-2 ml-3 pl-3 space-y-2" style={{ borderLeft: "2px solid var(--border)" }}>
            {collapsed ? (
              <button className="text-xs hover:underline cursor-pointer" style={{ color: "var(--text-muted)" }} onClick={() => setCollapsed(false)}>
                Show {countDesc(node)} hidden repl{countDesc(node) === 1 ? "y" : "ies"}
              </button>
            ) : (
              <>
                {node.children.map((c) => <Node key={c.id} node={c} viewerId={viewerId} depth={depth + 1} focusId={focusId} onChanged={onChanged} />)}
                {node.children.length > 2 && (
                  <button className="text-xs hover:underline cursor-pointer" style={{ color: "var(--text-muted)" }} onClick={() => setCollapsed(true)}>Collapse</button>
                )}
              </>
            )}
          </div>
        )
      )}
    </div>
  );
}
