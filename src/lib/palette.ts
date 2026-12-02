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

/** Runs in <head> before first paint so there is no flash of the default color. */
export const PALETTE_BOOT_SCRIPT = `try{var p=localStorage.getItem(${JSON.stringify(PALETTE_STORAGE_KEY)});if(p&&${JSON.stringify(PALETTES.map((p) => p.id))}.indexOf(p)>0)document.documentElement.setAttribute("data-palette",p)}catch(e){}`;
