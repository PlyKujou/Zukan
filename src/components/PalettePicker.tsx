"use client";

import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { PALETTES, applyPalette, currentPalette, type PaletteId } from "@/lib/palette";

/**
 * Color scheme picker. Applies instantly on this device; when signed in it is
 * also saved to user_settings.palette so it follows the account to other devices
 * (see PaletteSync in Sidebar).
 */
export function PalettePicker({ onChange }: { onChange?: (id: PaletteId) => void }) {
  const [current, setCurrent] = useState<PaletteId | null>(null);
  const [saveError, setSaveError] = useState(false);

  useEffect(() => setCurrent(currentPalette()), []);

  async function pick(id: PaletteId) {
    setCurrent(id);
    applyPalette(id);
    onChange?.(id);
    setSaveError(false);
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const { error } = await supabase.from("user_settings").update({ palette: id }).eq("user_id", user.id);
    if (error) setSaveError(true);
  }

  return (
    <div>
      <div role="radiogroup" aria-label="Color scheme" className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
        {PALETTES.map((p) => {
          const on = current === p.id;
          return (
            <button
              key={p.id}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => pick(p.id)}
              // data-palette scopes --accent to this palette, in the current mode
              data-palette={p.id}
              className="relative text-left rounded-xl p-3 cursor-pointer transition-colors"
              style={{
                backgroundColor: on ? "var(--surface-2)" : "var(--surface)",
                border: `1px solid ${on ? "var(--accent)" : "var(--border)"}`,
                boxShadow: on ? "0 0 0 1px var(--accent)" : undefined,
              }}
            >
              <div className="flex items-center gap-2.5 mb-2">
                <span className="w-7 h-7 rounded-full shrink-0 flex items-center justify-center" style={{ backgroundColor: "var(--accent)" }}>
                  {on && <Check size={14} strokeWidth={3} style={{ color: "var(--on-accent)" }} />}
                </span>
                <span className="text-sm font-semibold">{p.label}</span>
              </div>
              <p className="text-xs leading-snug" style={{ color: "var(--text-muted)" }}>{p.vibe}</p>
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
