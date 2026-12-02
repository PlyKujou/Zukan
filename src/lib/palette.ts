// Color schemes (accent palettes). The CSS for each lives in globals.css under
// [data-palette="…"]; this file is the list the pickers show and the helpers
// that apply/persist a choice. Add a palette in both places (and in the check
// constraint in supabase/migrations/012_palette.sql).

export const PALETTES = [
  { id: "vermilion", label: "Vermilion", swatch: "#ff4e2a", vibe: "Hanko seal — the classic" },
  { id: "sakura",    label: "Sakura",    swatch: "#ff7aa8", vibe: "Spring blossoms" },
  { id: "matcha",    label: "Matcha",    swatch: "#7fd18b", vibe: "Calm green" },
  { id: "indigo",    label: "Indigo",    swatch: "#8b8cff", vibe: "Night sky" },
  { id: "tsuki",     label: "Tsuki",     swatch: "#e8d27a", vibe: "Moonlight gold" },
  { id: "ocean",     label: "Ocean",     swatch: "#4fc3f7", vibe: "Clear water" },
] as const;

export type PaletteId = (typeof PALETTES)[number]["id"];
export const DEFAULT_PALETTE: PaletteId = "vermilion";
export const PALETTE_STORAGE_KEY = "zukan-palette";

export function isPalette(v: unknown): v is PaletteId {
  return typeof v === "string" && PALETTES.some((p) => p.id === v);
}

/** Apply on this device: sets <html data-palette> and remembers it locally. */
export function applyPalette(id: PaletteId) {
  if (id === DEFAULT_PALETTE) document.documentElement.removeAttribute("data-palette");
  else document.documentElement.setAttribute("data-palette", id);
  try { localStorage.setItem(PALETTE_STORAGE_KEY, id); } catch { /* private mode */ }
}

export function currentPalette(): PaletteId {
  const v = typeof document !== "undefined" ? document.documentElement.getAttribute("data-palette") : null;
  return isPalette(v) ? v : DEFAULT_PALETTE;
}

// ─── Light / dark mode ──────────────────────────────────────────────────────
// The preference is light, dark or system; <html data-mode="light"> is set only
// when the resolved mode is light (dark is the default look).

export const MODES = [
  { id: "dark",   label: "Dark",   hint: "Ink — warm blacks" },
  { id: "light",  label: "Light",  hint: "Paper — warm whites" },
  { id: "system", label: "System", hint: "Follow your device" },
] as const;

export type ModePref = (typeof MODES)[number]["id"];
export const DEFAULT_MODE: ModePref = "dark";
export const MODE_STORAGE_KEY = "zukan-mode";

export function isModePref(v: unknown): v is ModePref {
  return typeof v === "string" && MODES.some((m) => m.id === v);
}

const LIGHT_QUERY = "(prefers-color-scheme: light)";

function resolveMode(pref: ModePref): "dark" | "light" {
  if (pref === "system") return window.matchMedia(LIGHT_QUERY).matches ? "light" : "dark";
  return pref;
}

function setModeAttr(pref: ModePref) {
  if (resolveMode(pref) === "light") document.documentElement.setAttribute("data-mode", "light");
  else document.documentElement.removeAttribute("data-mode");
}

/** Apply on this device and remember it. "system" follows OS changes live (see boot script). */
export function applyMode(pref: ModePref) {
  try { localStorage.setItem(MODE_STORAGE_KEY, pref); } catch { /* private mode */ }
  setModeAttr(pref);
}

export function currentMode(): ModePref {
  try {
    const v = localStorage.getItem(MODE_STORAGE_KEY);
    return isModePref(v) ? v : DEFAULT_MODE;
  } catch {
    return DEFAULT_MODE;
  }
}

/**
 * Runs in <head> before first paint so there is no flash of the wrong colors.
 * Also keeps "system" in step with the OS while the page is open.
 */
export const APPEARANCE_BOOT_SCRIPT = `try{
var d=document.documentElement,ls=localStorage;
var p=ls.getItem(${JSON.stringify(PALETTE_STORAGE_KEY)});
if(p&&${JSON.stringify(PALETTES.map((p) => p.id))}.indexOf(p)>0)d.setAttribute("data-palette",p);
var q=window.matchMedia(${JSON.stringify(LIGHT_QUERY)});
var sync=function(){var m=ls.getItem(${JSON.stringify(MODE_STORAGE_KEY)});var light=m==="light"||(m==="system"&&q.matches);if(light)d.setAttribute("data-mode","light");else d.removeAttribute("data-mode")};
sync();q.addEventListener("change",sync);
}catch(e){}`;
