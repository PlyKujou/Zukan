"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { GENRES } from "@/lib/genres";
import type { FeedPreferences, ProfileLite } from "@/lib/social/types";
import { api } from "./api";

interface Settings {
  isTeen: boolean;
  hasBirthDate: boolean;
  privacy: { profileVisibility: string; listVisibility: string; manualFollowApproval: boolean; discoverable: boolean; showCompat: boolean };
  safety: { dmPolicy: string; replyPolicy: string; mentionPolicy: string; showAdultMedia: boolean; sensitiveMediaBlur: boolean };
  content: { spoilerMode: string; autoShareListActivity: boolean };
  notifications: Record<string, { in_app?: boolean; email?: boolean }>;
}

const card = "card p-5 space-y-4 scroll-mt-20";

export function SocialSettings() {
  const [s, setS] = useState<Settings | null>(null);
  const [prefs, setPrefs] = useState<FeedPreferences | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Settings>("/api/social/settings").then(setS).catch((e) => setError(e.message));
    api<FeedPreferences>("/api/social/feed/preferences").then(setPrefs).catch(() => {});
  }, []);

  async function patch(body: Partial<Settings>) {
    setError(null);
    try {
      const next = await api<Settings>("/api/social/settings", { method: "PATCH", body });
      setS(next);
      flash("Saved");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
    }
  }
  async function savePrefs(p: Partial<FeedPreferences>, reset = false) {
    try {
      const next = await api<FeedPreferences>(`/api/social/feed/preferences${reset ? "?reset=1" : ""}`, { method: "PUT", body: reset ? {} : p });
      setPrefs(next);
      flash(reset ? "Recommendations reset" : "Feed updated");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
    }
  }
  function flash(msg: string) {
    setSaved(msg);
    setTimeout(() => setSaved(null), 1800);
  }

  if (!s) return <p className="text-sm" style={{ color: "var(--text-muted)" }}>{error ?? "Loading…"}</p>;

  return (
    <div className="space-y-5">
      <div aria-live="polite" className="fixed bottom-4 right-4 z-50">
        {saved && <div className="card px-3 py-2 text-sm shadow-xl">{saved}</div>}
        {error && <div className="card px-3 py-2 text-sm shadow-xl" style={{ color: "var(--destructive)" }}>{error}</div>}
      </div>

      {s.isTeen && (
        <div className="card p-4 text-sm" style={{ borderColor: "var(--accent-2)" }}>
          Because you&apos;re under 18, some protections always stay on — even with a public profile: only people you follow each other with can message you, invite you to lists or send recommendations; adults you don&apos;t follow each other with can&apos;t reply to or mention you; you won&apos;t be suggested to adults; links are blocked in messages; and adult titles are hidden.
        </div>
      )}

      {prefs && (
        <section id="feed" className={card} aria-labelledby="feed-h">
          <h2 id="feed-h" className="text-lg font-bold">Your feed</h2>
          <Row label="Open on" hint="Following is always chronological.">
            <Select value={prefs.defaultTab} onChange={(v) => savePrefs({ defaultTab: v as "for_you" })} options={[["for_you", "For you"], ["following", "Following"]]} />
          </Row>
          <Toggle label="Personalized recommendations" hint="Off: For You only uses people you follow and what's popular." checked={prefs.personalized} onChange={(v) => savePrefs({ personalized: v })} />
          <div className="space-y-3">
            <p className="text-sm font-medium">Mix</p>
            {(["following", "interests", "trending", "guilds"] as const).map((k) => (
              <label key={k} className="flex items-center gap-3 text-sm">
                <span className="w-24 capitalize" style={{ color: "var(--text-muted)" }}>{k}</span>
                <input type="range" min={0} max={100} step={10} defaultValue={prefs.mix[k]} className="flex-1 accent-[var(--accent)]"
                  onMouseUp={(e) => savePrefs({ mix: { ...prefs.mix, [k]: Number((e.target as HTMLInputElement).value) } })}
                  onKeyUp={(e) => savePrefs({ mix: { ...prefs.mix, [k]: Number((e.target as HTMLInputElement).value) } })}
                  onTouchEnd={(e) => savePrefs({ mix: { ...prefs.mix, [k]: Number((e.target as HTMLInputElement).value) } })} aria-label={`${k} share`} />
              </label>
            ))}
          </div>
          <div>
            <p className="text-sm font-medium mb-2">Genres <span className="font-normal" style={{ color: "var(--text-muted)" }}>— tap to cycle more / less / neutral</span></p>
            <div className="flex flex-wrap gap-1.5">
              {GENRES.map((g) => {
                const v = prefs.genres[g] ?? 0;
                return (
                  <button key={g} onClick={() => savePrefs({ genres: { ...prefs.genres, [g]: v === 0 ? 1 : v === 1 ? -1 : 0 } })}
                    className="px-2.5 py-1 rounded-full text-xs cursor-pointer"
                    style={{
                      backgroundColor: v === 1 ? "var(--accent-dim)" : v === -1 ? "transparent" : "var(--surface-2)",
                      color: v === 1 ? "var(--accent)" : v === -1 ? "var(--text-muted)" : "var(--text)",
                      border: `1px solid ${v === 1 ? "var(--accent-dim-border)" : "var(--border)"}`,
                      textDecoration: v === -1 ? "line-through" : undefined,
                    }} aria-label={`${g}: ${v === 1 ? "more" : v === -1 ? "less" : "neutral"}`}>
                    {v === 1 ? "+ " : v === -1 ? "− " : ""}{g}
                  </button>
                );
              })}
            </div>
          </div>
          <Toggle label="Anime" checked={prefs.mediaTypes.anime} onChange={(v) => savePrefs({ mediaTypes: { ...prefs.mediaTypes, anime: v } })} />
          <Toggle label="Manga" checked={prefs.mediaTypes.manga} onChange={(v) => savePrefs({ mediaTypes: { ...prefs.mediaTypes, manga: v } })} />
          <Toggle label="Show list updates from people I follow" checked={prefs.showListActivity} onChange={(v) => savePrefs({ showListActivity: v })} />
          <Toggle label="Show shares" checked={prefs.showReposts} onChange={(v) => savePrefs({ showReposts: v })} />
          <Toggle label="Hide posts I've already seen" checked={prefs.hideSeenPosts} onChange={(v) => savePrefs({ hideSeenPosts: v })} />
          <button className="btn btn-ghost text-xs" onClick={() => savePrefs({}, true)}>Reset my recommendations</button>
        </section>
      )}

      <section id="privacy" className={card} aria-labelledby="privacy-h">
        <h2 id="privacy-h" className="text-lg font-bold">Privacy</h2>
        <Row label="Who can see my profile">
          <Select value={s.privacy.profileVisibility} onChange={(v) => patch({ privacy: { ...s.privacy, profileVisibility: v } })} options={[["public", "Everyone"], ["followers", "Approved followers"], ["private", "Private"]]} />
        </Row>
        <Row label="Who can see my lists & ratings">
          <Select value={s.privacy.listVisibility} onChange={(v) => patch({ privacy: { ...s.privacy, listVisibility: v } })} options={[["public", "Anyone who can see my profile"], ["followers", "Followers"], ["only_me", "Only me"]]} />
        </Row>
        <Toggle label="Approve new followers" hint="Always on for private profiles." checked={s.privacy.manualFollowApproval || s.privacy.profileVisibility !== "public"} disabled={s.privacy.profileVisibility !== "public"} onChange={(v) => patch({ privacy: { ...s.privacy, manualFollowApproval: v } })} />
        <Toggle label="Suggest my account to others" checked={s.privacy.discoverable} onChange={(v) => patch({ privacy: { ...s.privacy, discoverable: v } })} />
        <Toggle label="Show taste compatibility on my profile" checked={s.privacy.showCompat} onChange={(v) => patch({ privacy: { ...s.privacy, showCompat: v } })} />
        <Toggle label="Share my list updates in followers' feeds" checked={s.content.autoShareListActivity} onChange={(v) => patch({ content: { ...s.content, autoShareListActivity: v } })} />
      </section>

      <section id="safety" className={card} aria-labelledby="safety-h">
        <h2 id="safety-h" className="text-lg font-bold">Safety</h2>
        <Row label="Who can reply to my posts (default)">
          <Select value={s.safety.replyPolicy} onChange={(v) => patch({ safety: { ...s.safety, replyPolicy: v } })} options={[["everyone", "Everyone"], ["following", "People I follow"], ["mutuals", "Mutuals"]]} />
        </Row>
        <Row label="Who can mention me">
          <Select value={s.safety.mentionPolicy} onChange={(v) => patch({ safety: { ...s.safety, mentionPolicy: v } })} options={[["everyone", "Everyone"], ["following", "People I follow"], ["mutuals", "Mutuals"]]} />
        </Row>
        <Row label="Who can message me, send recommendations & list invites"
          hint={s.isTeen ? "Locked to mutuals for under-18 accounts." : "“Everyone”: people you don't follow land in Message requests and can send one message until you accept."}>
          <Select value={s.safety.dmPolicy} disabled={s.isTeen} onChange={(v) => patch({ safety: { ...s.safety, dmPolicy: v } })} options={[["everyone", "Everyone (requests from strangers)"], ["following", "People I follow"], ["mutuals", "Mutuals"], ["none", "No one"]]} />
        </Row>
        <Toggle label="Show adult titles" hint={s.isTeen ? "Not available for under-18 accounts." : !s.hasBirthDate ? "Confirm your age first." : undefined} disabled={s.isTeen || !s.hasBirthDate} checked={s.safety.showAdultMedia} onChange={(v) => patch({ safety: { ...s.safety, showAdultMedia: v } })} />
      </section>

      <section id="spoilers" className={card} aria-labelledby="spoilers-h">
        <h2 id="spoilers-h" className="text-lg font-bold">Spoilers</h2>
        <Row label="Hide spoilers" hint="“Based on my progress” uses your episode/chapter count on each title.">
          <Select value={s.content.spoilerMode} onChange={(v) => patch({ content: { ...s.content, spoilerMode: v } })} options={[["progress", "Based on my progress"], ["hide_all", "Always hide"], ["show_all", "Never hide"]]} />
        </Row>
        <MutedTerms />
      </section>

      <FollowRequests />
      <PeopleLists />
      <Moderation />
    </div>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-2 justify-between">
      <div><p className="text-sm">{label}</p>{hint && <p className="text-xs" style={{ color: "var(--text-muted)" }}>{hint}</p>}</div>
      {children}
    </div>
  );
}

function Select({ value, onChange, options, disabled }: { value: string; onChange: (v: string) => void; options: [string, string][]; disabled?: boolean }) {
  return (
    <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className="text-sm rounded-lg px-2.5 py-1.5 disabled:opacity-60" style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }}>
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
}

function Toggle({ label, hint, checked, onChange, disabled }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className={`flex items-center justify-between gap-3 ${disabled ? "opacity-60" : "cursor-pointer"}`}>
      <span><span className="text-sm block">{label}</span>{hint && <span className="text-xs" style={{ color: "var(--text-muted)" }}>{hint}</span>}</span>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="w-9 h-5 accent-[var(--accent)]" />
    </label>
  );
}

function MutedTerms() {
  const [items, setItems] = useState<{ id: string; term: string | null; media_type: string | null; mal_id: number | null }[]>([]);
  const [term, setTerm] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api<{ items: typeof items }>("/api/social/muted-terms").then((r) => setItems(r.items)).catch(() => {}); }, []);
  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!term.trim()) return;
    try {
      const r = await api<{ id: string }>("/api/social/muted-terms", { body: { term: term.trim() } });
      setItems([{ id: r.id, term: term.trim().toLowerCase(), media_type: null, mal_id: null }, ...items]);
      setTerm("");
    } catch (err) { setError(err instanceof Error ? err.message : "Couldn't add."); }
  }
  async function remove(id: string) {
    await api(`/api/social/muted-terms/${id}`, { method: "DELETE" });
    setItems(items.filter((i) => i.id !== id));
  }
  return (
    <div className="space-y-2">
      <p className="text-sm">Muted words <span className="text-xs" style={{ color: "var(--text-muted)" }}>— posts containing these are hidden from your feeds</span></p>
      <form onSubmit={add} className="flex gap-2">
        <input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="e.g. a character name" maxLength={100} className="flex-1 px-3 py-1.5 text-sm rounded-lg" style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }} aria-label="Word to mute" />
        <button className="btn btn-secondary !py-1.5">Mute</button>
      </form>
      {error && <p className="text-xs" style={{ color: "var(--destructive)" }}>{error}</p>}
      <div className="flex flex-wrap gap-1.5">
        {items.map((i) => (
          <span key={i.id} className="flex items-center gap-1 pl-2.5 pr-1 py-0.5 rounded-full text-xs" style={{ backgroundColor: "var(--surface-2)", border: "1px solid var(--border)" }}>
            {i.term ?? `${i.media_type} #${i.mal_id}`}
            <button onClick={() => remove(i.id)} aria-label={`Unmute ${i.term ?? "title"}`} className="p-0.5 rounded-full hover:bg-[var(--border)] cursor-pointer"><X size={11} /></button>
          </span>
        ))}
      </div>
    </div>
  );
}

function FollowRequests() {
  const [items, setItems] = useState<{ requestedAt: string; user: ProfileLite }[] | null>(null);
  useEffect(() => { api<{ items: { requestedAt: string; user: ProfileLite }[] }>("/api/social/follow-requests").then((r) => setItems(r.items)).catch(() => setItems([])); }, []);
  async function act(id: string, action: "accept" | "decline") {
    await api(`/api/social/follow-requests/${id}`, { body: { action } });
    setItems((prev) => prev!.filter((x) => x.user.id !== id));
  }
  return (
    <section id="requests" className={card} aria-labelledby="req-h">
      <h2 id="req-h" className="text-lg font-bold">Follow requests</h2>
      {!items?.length ? <p className="text-sm" style={{ color: "var(--text-muted)" }}>No pending requests.</p> : (
        <ul className="space-y-2">
          {items.map((r) => (
            <li key={r.user.id} className="flex items-center gap-2 text-sm">
              <a href={`/profile/${encodeURIComponent(r.user.username)}`} className="flex-1 font-medium hover:underline">{r.user.displayName || r.user.username} <span style={{ color: "var(--text-muted)" }}>@{r.user.username}</span></a>
              <button className="btn btn-primary !py-1 !px-2.5 text-xs" onClick={() => act(r.user.id, "accept")}>Accept</button>
              <button className="btn btn-ghost !py-1 !px-2.5 text-xs" onClick={() => act(r.user.id, "decline")}>Decline</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PeopleLists() {
  const [blocks, setBlocks] = useState<{ user: ProfileLite }[]>([]);
  const [mutes, setMutes] = useState<{ user: ProfileLite; expiresAt: string | null }[]>([]);
  useEffect(() => {
    api<{ items: { user: ProfileLite }[] }>("/api/social/blocks").then((r) => setBlocks(r.items)).catch(() => {});
    api<{ items: { user: ProfileLite; expiresAt: string | null }[] }>("/api/social/mutes").then((r) => setMutes(r.items)).catch(() => {});
  }, []);
  return (
    <section id="blocked" className={card} aria-labelledby="blk-h">
      <h2 id="blk-h" className="text-lg font-bold">Blocked & muted</h2>
      <p className="text-xs" style={{ color: "var(--text-muted)" }}>Blocked accounts can&apos;t see your profile or posts, follow you, reply, mention you, or invite you. They aren&apos;t told. Muting just hides them from you.</p>
      <List title="Blocked" items={blocks.map((b) => b.user)} action="Unblock" onAction={async (id) => { await api(`/api/social/blocks/${id}`, { method: "DELETE" }); setBlocks(blocks.filter((b) => b.user.id !== id)); }} />
      <List title="Muted" items={mutes.map((m) => m.user)} action="Unmute" onAction={async (id) => { await api(`/api/social/mutes/${id}`, { method: "DELETE" }); setMutes(mutes.filter((m) => m.user.id !== id)); }} />
    </section>
  );
}

function List({ title, items, action, onAction }: { title: string; items: ProfileLite[]; action: string; onAction: (id: string) => void }) {
  return (
    <div>
      <p className="text-sm font-medium mb-1.5">{title} <span className="font-mono-nums text-xs" style={{ color: "var(--text-muted)" }}>{items.length}</span></p>
      {items.length === 0 ? <p className="text-xs" style={{ color: "var(--text-muted)" }}>None.</p> : (
        <ul className="space-y-1.5">
          {items.map((u) => (
            <li key={u.id} className="flex items-center justify-between text-sm">
              <span>{u.displayName || u.username} <span style={{ color: "var(--text-muted)" }}>@{u.username}</span></span>
              <button className="btn btn-ghost !py-1 !px-2.5 text-xs" onClick={() => onAction(u.id)}>{action}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface ActionRow { id: string; action: string; reason_code: string; note: string | null; created_at: string; appeal: { status: string } | null }

function Moderation() {
  const [actions, setActions] = useState<ActionRow[]>([]);
  const [reports, setReports] = useState<{ id: string; reason: string; outcome: string | null; created_at: string; target_type: string }[]>([]);
  const [appealing, setAppealing] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<{ items: ActionRow[] }>("/api/social/appeals").then((r) => setActions(r.items)).catch(() => {});
    api<{ items: typeof reports }>("/api/social/reports").then((r) => setReports(r.items)).catch(() => {});
  }, []);
  async function appeal(id: string) {
    try {
      await api("/api/social/appeals", { body: { actionId: id, body: text } });
      setActions(actions.map((a) => (a.id === id ? { ...a, appeal: { status: "open" } } : a)));
      setAppealing(null); setText("");
    } catch (e) { setError(e instanceof Error ? e.message : "Couldn't send appeal."); }
  }
  return (
    <section id="moderation" className={card} aria-labelledby="mod-h">
      <h2 id="mod-h" className="text-lg font-bold">Moderation</h2>
      <div>
        <p className="text-sm font-medium mb-1.5">Actions on my account</p>
        {actions.length === 0 ? <p className="text-xs" style={{ color: "var(--text-muted)" }}>None — thanks for keeping Zukan kind.</p> : (
          <ul className="space-y-2">
            {actions.map((a) => (
              <li key={a.id} className="text-sm rounded-lg p-3" style={{ backgroundColor: "var(--surface-2)" }}>
                <p><span className="font-medium capitalize">{a.action.replace(/_/g, " ")}</span> <span style={{ color: "var(--text-muted)" }}>· {a.reason_code} · {new Date(a.created_at).toLocaleDateString()}</span></p>
                {a.appeal ? <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>Appeal {a.appeal.status === "open" ? "under review" : a.appeal.status}</p>
                  : appealing === a.id ? (
                    <div className="mt-2 space-y-2">
                      <textarea value={text} onChange={(e) => setText(e.target.value.slice(0, 2000))} rows={3} placeholder="Explain why this should be reconsidered (10+ characters)" className="w-full px-3 py-2 text-sm rounded-lg" style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)" }} />
                      {error && <p className="text-xs" style={{ color: "var(--destructive)" }}>{error}</p>}
                      <div className="flex gap-2"><button className="btn btn-primary !py-1 text-xs" disabled={text.trim().length < 10} onClick={() => appeal(a.id)}>Send appeal</button><button className="btn btn-ghost !py-1 text-xs" onClick={() => setAppealing(null)}>Cancel</button></div>
                    </div>
                  ) : a.action !== "dismiss" && a.action !== "restore" ? <button className="text-xs mt-1 hover:underline cursor-pointer" style={{ color: "var(--accent)" }} onClick={() => setAppealing(a.id)}>Appeal</button> : null}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <p className="text-sm font-medium mb-1.5">My reports</p>
        {reports.length === 0 ? <p className="text-xs" style={{ color: "var(--text-muted)" }}>You haven&apos;t reported anything.</p> : (
          <ul className="space-y-1 text-sm">
            {reports.map((r) => (
              <li key={r.id} className="flex justify-between"><span>{r.target_type} · {r.reason.replace(/_/g, " ")}</span><span className="text-xs" style={{ color: "var(--text-muted)" }}>{r.outcome === "actioned" ? "Action taken" : r.outcome === "no_violation" ? "No violation found" : "Under review"}</span></li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
