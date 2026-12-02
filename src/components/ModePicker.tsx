"use client";

import { useEffect, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { MODES, applyMode, currentMode, type ModePref } from "@/lib/palette";

const ICONS = { dark: Moon, light: Sun, system: Monitor } as const;

/**
 * Light / dark / system. Applies instantly on this device; when signed in it is
 * also saved to user_settings.color_mode so it follows the account.
 */
export function ModePicker() {
  const [current, setCurrent] = useState<ModePref | null>(null);
  const [saveError, setSaveError] = useState(false);

  useEffect(() => setCurrent(currentMode()), []);

  async function pick(id: ModePref) {
    setCurrent(id);
    applyMode(id);
    setSaveError(false);
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const { error } = await supabase.from("user_settings").update({ color_mode: id }).eq("user_id", user.id);
    if (error) setSaveError(true);
  }

  return (
    <div>
      <div role="radiogroup" aria-label="Light or dark mode" className="grid grid-cols-3 gap-2.5">
        {MODES.map((m) => {
          const on = current === m.id;
          const Icon = ICONS[m.id];
          return (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => pick(m.id)}
              className="text-left rounded-xl p-3 cursor-pointer transition-colors"
              style={{
                backgroundColor: on ? "var(--surface-2)" : "var(--surface)",
                border: `1px solid ${on ? "var(--accent)" : "var(--border)"}`,
                boxShadow: on ? "0 0 0 1px var(--accent)" : undefined,
              }}
            >
              <div className="flex items-center gap-2 mb-1">
                <Icon size={16} strokeWidth={2} style={{ color: on ? "var(--accent)" : "var(--text-muted)" }} />
                <span className="text-sm font-semibold">{m.label}</span>
              </div>
              <p className="text-xs leading-snug" style={{ color: "var(--text-muted)" }}>{m.hint}</p>
            </button>
          );
        })}
      </div>
      {saveError && (
        <p className="text-xs mt-2" style={{ color: "var(--text-muted)" }}>
          Saved on this device only — couldn&apos;t sync it to your account right now.
        </p>
      )}
    </div>
  );
}
