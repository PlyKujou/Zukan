import { Check, Trophy } from "lucide-react";
import { CATEGORY_LABELS, CATEGORY_ORDER, type Achievement } from "@/lib/achievements";

interface Props {
  achievements: Achievement[];
  isOwner: boolean;
}

export function AchievementsPanel({ achievements, isOwner }: Props) {
  const earned = achievements.filter((a) => a.earned).length;
  const pct = achievements.length ? Math.round((earned / achievements.length) * 100) : 0;

  return (
    <div className="space-y-8">
      {/* Summary */}
      <div className="card p-5 flex items-center gap-5">
        <span
          className="w-12 h-12 rounded-xl flex items-center justify-center shrink-0"
          style={{ backgroundColor: "var(--accent-dim)", color: "var(--accent)", border: "1px solid var(--accent-dim-border)" }}
        >
          <Trophy size={22} strokeWidth={2} />
        </span>
        <div className="flex-1 min-w-0">
          <div className="flex items-baseline justify-between gap-3 mb-2">
            <p className="font-semibold">
              <span className="font-mono-nums">{earned}</span>
              <span style={{ color: "var(--text-muted)" }}> / <span className="font-mono-nums">{achievements.length}</span> unlocked</span>
            </p>
            <span className="text-sm font-mono-nums" style={{ color: "var(--text-muted)" }}>{pct}%</span>
          </div>
          <ProgressBar value={pct} max={100} />
          {isOwner && earned < achievements.length && (
            <p className="text-xs mt-2" style={{ color: "var(--text-muted)" }}>
              More achievements are on the way.
            </p>
          )}
        </div>
      </div>

      {CATEGORY_ORDER.map((cat) => {
        const items = achievements.filter((a) => a.category === cat);
        if (items.length === 0) return null;
        return (
          <section key={cat}>
            <h2 className="eyebrow mb-3">
              {CATEGORY_LABELS[cat]}
              <span className="ml-2 font-mono-nums" style={{ letterSpacing: 0 }}>
                {items.filter((a) => a.earned).length}/{items.length}
              </span>
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {items.map((a) => <AchievementCard key={a.id} a={a} />)}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function AchievementCard({ a }: { a: Achievement }) {
  const Icon = a.icon;
  return (
    <div
      className="rounded-xl p-4 flex flex-col gap-3"
      style={{
        backgroundColor: "var(--surface)",
        border: `1px solid ${a.earned ? "var(--accent-dim-border)" : "var(--border)"}`,
      }}
    >
      <div className="flex items-start gap-3">
        <span
          className="w-10 h-10 rounded-lg flex items-center justify-center shrink-0"
          style={{
            backgroundColor: a.earned ? "var(--accent-dim)" : "var(--surface-2)",
            color: a.earned ? "var(--accent)" : "var(--text-muted)",
          }}
        >
          <Icon size={18} strokeWidth={2} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold" style={{ color: a.earned ? "var(--text)" : "var(--text-muted)" }}>{a.label}</p>
          <p className="text-xs mt-0.5" style={{ color: "var(--text-muted)" }}>{a.desc}</p>
        </div>
        {a.earned && <Check size={14} strokeWidth={3} className="shrink-0 mt-1" style={{ color: "var(--success)" }} aria-label="Unlocked" />}
      </div>
      {a.target > 1 && (
        <div>
          <ProgressBar value={a.current} max={a.target} muted={!a.earned} />
          <p className="text-[11px] mt-1 text-right font-mono-nums" style={{ color: "var(--text-muted)" }}>
            {a.current}/{a.target}
          </p>
        </div>
      )}
    </div>
  );
}

function ProgressBar({ value, max, muted = false }: { value: number; max: number; muted?: boolean }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className="h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: "var(--surface-2)" }}>
      <div
        className="h-full rounded-full"
        style={{ width: `${pct}%`, backgroundColor: muted ? "var(--text-muted)" : "var(--accent)" }}
      />
    </div>
  );
}
