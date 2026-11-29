# Zukan Design System

> Status: **Proposal / v0.1** — planning document. Nothing here has been implemented yet.
> Companion doc: [`UI_UX_ROADMAP.md`](./UI_UX_ROADMAP.md) (audit, page layouts, phased rollout).
> Source of truth for current styles: `src/app/globals.css`, `src/lib/listStatus.ts`.

---

## 1. Identity

**Zukan (図鑑)** means *illustrated encyclopedia* — the field guide a collector carries.
The design language leans into that: Zukan is **a personal archive you are proud to show
off, inside a community that talks about what's in it**.

| Borrowed idea (concept only) | From | How Zukan reinterprets it |
|---|---|---|
| Diary-first logging, poster grids, "the poster is the hero" | Letterboxd | **Catalog entries** — every log is a dated index card; posters are framed like specimens. |
| Profile showcases, levels, cosmetic items earned through play | Steam | **Showcase shelves + earned cosmetics** (banners, frames, themes) unlocked by *activity*, not payment. |
| Status-coded lists, dense data, power-user list tools | AniList | **Status is a first-class color system**, with list density controls. |
| Servers, roles, presence, chat-like threads | Discord | **Guilds** with role colors, a members rail and real-time-feeling threads. |

### Visual signature (what makes it *not* any of the above)

1. **Ink & Paper.** Warm, slightly brown blacks (dark) and warm paper (light) — never cool
   gray, never pure `#000`/`#fff`. Film grain texture stays in dark mode.
2. **Hanko vermilion.** A single, confident seal-red accent (`#ff4e2a`). It is used like a
   stamp: sparingly, for the primary action, the active state and earned achievements.
3. **Catalog typography.** Geist Sans for content, Geist Mono for *indexing*: eyebrows,
   counts, dates, scores, episode numbers. Numbers always use tabular figures.
4. **Stamps, not badges.** Achievements and milestones render as circular ink stamps
   (slightly rotated, with a rough edge mask), not glossy trophies.
5. **Index tabs.** Section headers carry a mono eyebrow + number (`01 — Continue Watching`)
   like the thumb-tabs of a printed field guide.

### Design principles

1. **Media first, chrome second.** Cover art carries the color. UI surfaces stay quiet.
2. **One accent per view.** Vermilion marks *the* primary action. Status colors carry list
   meaning. Nothing else is saturated.
3. **Personal, but legible.** Users can customize heavily, but no cosmetic may break
   contrast, layout or another viewer's accessibility settings.
4. **Fast logging.** Any media tile can be logged in ≤ 2 interactions from anywhere.
5. **Separation of concerns.** List components (`media/`, `list/`) must not import social
   components (`social/`). This mirrors the CLAUDE.md rule for the data layer.

---

## 2. Token architecture

Three tiers. Components may only reference **semantic** or **component** tokens, never
primitives or raw hex.

```
primitives      →   semantic             →   component
--ink-950           --color-bg                --button-primary-bg
--vermilion-500     --color-accent            --card-radius
--jade-400          --color-status-completed  --media-card-title-size
```

### 2.1 Theme axes

Theming is controlled by **three independent axes**, each set as a `data-` attribute on
`<html>` (app-wide) or on a scoped container (a profile page):

| Axis | Attribute | Values | Controls |
|---|---|---|---|
| Mode | `data-mode` | `dark` (default), `light`, `system` | Neutrals, text, borders, elevation. |
| Palette | `data-palette` | `vermilion` (default), `sakura`, `matcha`, `indigo`, `tsuki`, `custom` | `--color-accent*` only. |
| Theme | `data-theme` | `ink` (default), plus unlockable themes (§8) | Structural: radius, texture, display font, density, card treatment. |

Precedence is **theme → palette → mode**. A theme may pin a mode (for example `neon` is
dark-only). In that case the mode toggle shows "Set by theme".

The existing empty `[data-theme]` slot in `globals.css` is where this hooks in. The
current values become the `ink` theme in `dark` mode with the `vermilion` palette, so the
default look does not change.

### 2.2 Implementation shape (Tailwind v4)

```css
/* tokens.css — primitives (never used directly in components) */
:root {
  --ink-950: #0b0908; --ink-900: #14100e; --ink-850: #1e1815; --ink-800: #2b241f;
  --ink-600: #75665a; --ink-400: #9c8f80; --ink-100: #f4ede3;
  --paper-50: #fffcf7; --paper-100: #f6f1e9; --paper-200: #ece5d9; --paper-300: #d9cfbf;
  --paper-500: #8f8170; --paper-700: #6a5d50; --paper-950: #1c1612;
  --vermilion-400: #ff6f4f; --vermilion-500: #ff4e2a; --vermilion-700: #c4351a;
}

/* semantic — dark (default) */
:root, [data-mode="dark"] {
  --color-bg: var(--ink-950);
  --color-surface: var(--ink-900);
  --color-surface-raised: var(--ink-850);
  --color-border: var(--ink-800);          /* decorative dividers */
  --color-border-strong: var(--ink-600);   /* form controls, ≥3:1 */
  --color-text: var(--ink-100);
  --color-text-muted: var(--ink-400);
  --color-accent: var(--vermilion-500);
  --color-accent-hover: var(--vermilion-400);
  --color-on-accent: #140a06;              /* see §3.3 */
}
[data-mode="light"] { /* §3.2 values */ }

/* Tailwind bridge — utilities like bg-surface, text-muted, border-strong */
@theme inline {
  --color-bg: var(--color-bg);
  --color-surface: var(--color-surface);
  /* … */
}
```

**Rule:** no `style={{ color: "var(--…)" }}` in new code. Use the generated utilities
(`text-muted`, `bg-surface`, `border-border`). Inline `style` is reserved for truly dynamic
values such as progress width, a user's banner focal point, or status color from data.

### 2.3 No flash of the wrong theme

- Persist `mode`, `palette` and `theme` in a **cookie** (not only `localStorage`, which is
  what `ThemeSwitcher.tsx` uses today), so `layout.tsx` can render the right attributes
  on the server.
- For `system` mode, use an inline `<script>` in `<head>` that resolves
  `prefers-color-scheme` before first paint, plus `<meta name="color-scheme">`.
- For logged-in users, later sync to their profile (requires a backend field; see roadmap).

---

## 3. Color

### 3.1 Dark mode — "Ink" (default, matches today's palette)

| Token | Value | Use | Contrast |
|---|---|---|---|
| `--color-bg` | `#0b0908` | Page | — |
| `--color-surface` | `#14100e` | Cards, sidebar | — |
| `--color-surface-raised` | `#1e1815` | Popovers, menus, inputs-on-card | — |
| `--color-border` | `#2b241f` | Dividers, card outlines | decorative (1.3:1) |
| `--color-border-strong` | `#75665a` | Inputs, checkboxes, focusable outlines | 3.4:1 on surface ✅ |
| `--color-text` | `#f4ede3` | Body, headings | 17.1:1 ✅ |
| `--color-text-muted` | `#9c8f80` | Secondary text | 6.3:1 on bg, 5.6:1 on raised ✅ |
| `--color-accent` | `#ff4e2a` | Primary action, active nav | 6.0:1 as text on bg ✅ |
| `--color-accent-2` | `#ffb257` | Scores / stars only | 9.8:1 ✅ |
| `--color-on-accent` | `#140a06` | Text on accent fills | 5.9:1 ✅ |

### 3.2 Light mode — "Paper"

| Token | Value | Contrast |
|---|---|---|
| `--color-bg` | `#f6f1e9` | — |
| `--color-surface` | `#fffcf7` | — |
| `--color-surface-raised` | `#ece5d9` | — |
| `--color-border` | `#d9cfbf` | decorative |
| `--color-border-strong` | `#8f8170` | 3.7:1 ✅ |
| `--color-text` | `#1c1612` | 15.9:1 ✅ |
| `--color-text-muted` | `#6a5d50` | 5.7:1 on bg, 5.1:1 on raised ✅ |
| `--color-accent` | `#c4351a` | 5.3:1 as text ✅ |
| `--color-on-accent` | `#ffffff` | 5.4:1 ✅ |

Light mode has **no film grain**. Instead it uses a very faint paper fiber texture at 2%
opacity, or none. Shadows become warm (`rgba(60,40,20,0.08)`) instead of black.

### 3.3 Accessibility fix: text on the accent

Today `.btn-primary` puts white text on `#ff4e2a`, which is **3.29:1** and fails WCAG AA
for 14px text.

**Decided:** dark ink text (`#140a06`, 5.9:1) on the bright vermilion in dark mode. It
reads like a red seal pressed with black ink, which suits the brand. The fill stays
`#ff4e2a`. This applies to every accent fill: primary buttons, active tabs, the selected
status in menus, and count badges on active tabs (today `rgba(255,255,255,0.2)` on
white text becomes `rgb(20 10 6 / .15)` on ink text).

(Rejected alternative: white text on a darker `#c93512` fill, 5.25:1. It passed, but
lost the vibrancy.)

Light mode already passes with white on `#c4351a`.

### 3.4 Status colors (list semantics)

They move out of the hex map in `lib/listStatus.ts` into tokens, so they adapt per mode.
**Color is never the only signal.** Every status also has an icon and a label.

| Status | Icon (lucide) | Dark | Light |
|---|---|---|---|
| Watching / Reading | `PlayCircle` / `BookOpen` | `#ff4e2a` | `#c4351a` (5.3:1) |
| Completed | `CheckCircle2` | `#46d69a` (10.2:1) | `#137a52` (5.2:1) |
| Plan to Watch / Read | `Bookmark` | `#5eb0ff` (8.2:1) | `#1f6fc0` (5.0:1) |
| On Hold | `PauseCircle` | `#ffb257` | `#a35f00` (4.9:1) |
| Dropped | `XCircle` | `#9a8c7c` (5.8:1, was `#8a7d6e`) | `#6f6355` (5.7:1) |

Tokens: `--color-status-{watching|completed|planned|paused|dropped}` plus a `-subtle`
variant at 12% alpha for chips and row tints. `STATUS_COLORS` in `listStatus.ts` would
then map to `var(--color-status-…)` strings, so existing call sites keep working.

### 3.5 Rating scale

1–10 scores use a **single-hue ramp from the accent-2 amber**, not a red→green traffic
light. Low scores are not "errors". Use `--color-score` for the star and number. Use the
ramp `--score-1…--score-10` only in charts (the stats distribution).

**Score provenance must be visually distinct:**

- **Global/MAL score:** star glyph + amber number.
- **Zukan community score:** the Zukan mark (seal) + number in `--color-text`, labelled
  "Zukan" in its tooltip. This replaces today's bare "Z 7.8" text.
- **Your score:** filled pill in `--color-accent-subtle`, labelled "You".

### 3.6 Feedback colors

`--color-danger` (`#ff5c5c` / light `#b42318`), `--color-success` (status-completed),
`--color-warning` (status-paused), `--color-info` (status-planned). Each has `-subtle`
and `-on` variants.

### 3.7 Palettes (user-selectable accents)

Curated, contrast-validated accent sets. Each defines `accent`, `accent-hover`,
`on-accent` and `accent-subtle` for **both** modes.

| Palette | Dark accent | Light accent | Vibe |
|---|---|---|---|
| `vermilion` (default) | `#ff4e2a` | `#c4351a` | Hanko seal |
| `sakura` | `#ff7aa8` | `#b8336a` | Spring |
| `matcha` | `#7fd18b` | `#2f7a3d` | Calm |
| `indigo` | `#8b8cff` | `#4b46c8` | Night sky (nod to the original Zukan palette) |
| `tsuki` | `#e8d27a` | `#7a6414` | Moonlight |
| `custom` | user hex → auto-adjusted | auto-adjusted | Unlockable (§8) |

**Custom palette algorithm:** take the user's hex, convert to OKLCH, then clamp lightness
until text-on-bg ≥ 4.5:1 and on-accent ≥ 4.5:1 in each mode. Show the adjusted swatch
live. Never reject a color; adjust it.

---

## 4. Typography

| Role | Family | Notes |
|---|---|---|
| UI & content | Geist Sans | Already loaded via `geist` package. |
| Indexing / numbers | Geist Mono, `tnum` | Eyebrows, counts, scores, dates, episode numbers. |
| Japanese titles | `"Noto Sans JP"` fallback | Load only the subset needed; wrap native titles in `lang="ja"`. |
| Display (theme-optional) | Theme-defined | e.g. a serif for the `shoujo` theme. Default is Geist Sans 800. |

### Scale (base 15px, kept from today)

| Token | Size / line-height | Weight | Use |
|---|---|---|---|
| `display` | `clamp(2.75rem, 8vw, 6rem)` / 0.95 | 900 | Landing hero only |
| `h1` | 2rem / 1.15 | 700 | Page titles |
| `h2` | 1.375rem / 1.2 | 700 | Section titles |
| `h3` | 1.0625rem / 1.3 | 600 | Card titles |
| `body` | 0.9375rem / 1.6 | 400 | Default |
| `small` | 0.8125rem / 1.5 | 400–500 | Meta text |
| `caption` | 0.75rem / 1.4 | 500 | Minimum for readable text |
| `eyebrow` | 0.6875rem mono, `+0.16em`, uppercase | 500 | Labels |

**Floor:** nothing below `0.6875rem` (≈10.3px). Today some eyebrows are overridden to
`0.5625rem` (≈8.4px), and genre chips use `text-[10px]`. Those break the floor.

Headings keep `letter-spacing: -0.03em`. Line length for long-form (reviews, synopsis)
is capped at `68ch`.

---

## 5. Space, shape, depth, motion

### Spacing

A 4px base. Use Tailwind's default scale and standardize these rhythms:

- Within a component: `2` / `3` (8–12px)
- Between components: `4` / `6` (16–24px)
- Between page sections: `12` / `16` (48–64px)
- Page gutter: `4` mobile (16px), `6` ≥ sm, `8` ≥ xl

### Radius — collapse 7 values into 4 named roles

| Token | `ink` theme value | Use |
|---|---|---|
| `--radius-control` | 10px | Buttons, inputs, chips (pill chips use `full`) |
| `--radius-card` | 14px | Cards, popovers, dialogs |
| `--radius-media` | 10px | Poster/cover images |
| `--radius-full` | 9999px | Avatars, pills, status dots |

Themes override these (`brutalist` → 0, `soft` → 20px).

### Elevation

| Level | Dark | Light | Use |
|---|---|---|---|
| 0 | border only | border only | Cards at rest |
| 1 | `0 12px 32px rgb(0 0 0 / .35)` | `0 8px 24px rgb(60 40 20 / .08)` | Hover lift |
| 2 | `0 16px 48px rgb(0 0 0 / .55)` | `0 16px 40px rgb(60 40 20 / .14)` | Menus, popovers |
| 3 | 2 + scrim `rgb(0 0 0 / .6)` | 2 + scrim `rgb(28 22 18 / .4)` | Dialogs, sheets |

The many inline `rgba(0,0,0,0.4|0.5|0.55|0.65|0.7)` shadows and scrims collapse into
these four levels.

### Z-index

`base 0 · sticky 10 · sidebar 40 · overlay 50 · popover 60 · toast 70 · tooltip 80`.
Today both popovers and the drawer use `z-50`.

### Motion

The existing easing `cubic-bezier(0.22, 1, 0.36, 1)` becomes `--ease-out-expo`.

| Token | Duration | Use |
|---|---|---|
| `--dur-instant` | 100ms | Press, toggle |
| `--dur-fast` | 160ms | Menus, tooltips |
| `--dur-base` | 240ms | Card hover, tab indicator |
| `--dur-slow` | 400ms | Page enter, stagger |
| Spring | `stiffness 500, damping 40` | Shared-layout indicators (nav, tabs) |

`MotionConfig reducedMotion="user"` stays. Animated cosmetics (frames, banners) must
also respect it and pause when off-screen.

### Breakpoints & shell

Tailwind defaults (`sm 640 · md 768 · lg 1024 · xl 1280 · 2xl 1536`).

| Container | Max width | Use |
|---|---|---|
| `narrow` | 680px | Reading: feed, review editor, settings, auth |
| `default` | 1152px (`6xl`) | Most pages |
| `wide` | 1440px | Discovery grids, season calendar, dashboard |
| `bleed` | 100% | Hero banners, media backdrops |

Today pages use 8 different `max-w-*` values ad hoc. Each page should pick one of these
four containers via a `<Page width="…">` wrapper.

---

## 6. Iconography & imagery

- **Icons:** lucide-react only, 16px (inline) / 18px (nav) / 20px (icon buttons), stroke
  2 (2.5 for active). Decorative icons get `aria-hidden`.
- **No emoji as UI.** Guild icons currently use an emoji picker (`CreateGuildButton.tsx`).
  Replace it with a lucide-glyph + color picker, or an uploaded image (Supabase Storage).
  Achievement icons are already lucide.
- **Cover art:** always `2:3`, `object-cover`, `--radius-media`, a 1px inner border
  (`inset 0 0 0 1px rgb(255 255 255 / .06)`) so dark posters don't melt into the bg.
  Use a blurred placeholder with a dominant-color fill while loading.
- **Backdrops:** media detail and profile banners use a blurred, darkened copy of the
  cover/banner behind content with a `--scrim-gradient` token for guaranteed legibility.
- **Spoilers:** blurred block + "Show spoiler" button. Never color-only.

---

## 7. Component library

### 7.1 Directory layout (proposed)

```
src/components/
  ui/        # primitives — no data fetching, no Supabase, no domain knowledge
  media/     # covers, cards, scores, status, progress — list/catalog domain
  list/      # list entry rows, list editor, dashboard tabs
  social/    # reviews, comments, posts, feed items, follow, guild UI
  profile/   # banner, avatar+frame, showcase, stamps
  shell/     # sidebar, mobile tab bar, command palette, page header
```

Rule: `ui/` imports nothing from the others. `media/` and `list/` never import from
`social/`.

### 7.2 Primitives (`ui/`)

| Component | Replaces today | Key requirements |
|---|---|---|
| `Button` (`primary · secondary · ghost · danger · link`, `sm · md · lg`, `loading`) | `.btn*` classes + ad hoc inline buttons | Real `<button>`, `aria-busy` when loading, min 36px tall (44px touch). |
| `IconButton` | Hamburger, close, +1 episode | **Required `label` prop** → `aria-label`. |
| `Tabs` / `SegmentedControl` | 4 copy-pasted tab bars (dashboard, recs, profile edit, search) | `role="tablist"`, roving tabindex, ←/→ keys, `layoutId` indicator, optional count badge, URL-synced variant. |
| `Menu` / `Popover` | AnimeCard quick-add, AddToListButton panel, ThemeSwitcher | Escape closes, focus returns to trigger, outside click, arrow-key navigation, collision-aware placement. |
| `Dialog` / `Sheet` | Mobile drawer, CreateGuild modal | Focus trap, `aria-modal`, scroll lock. `Sheet` = bottom on mobile, side on desktop. |
| `Toast` | Inline `message` state per page | `aria-live="polite"`, undo action slot (e.g. "Removed from list · Undo"). |
| `Tooltip` | `title=` attributes | Keyboard reachable, 500ms delay. |
| `Input`, `Textarea`, `Select`, `Checkbox`, `Switch`, `Slider` | Global element styles | Visible label or `aria-label`, error + hint slots, `--color-border-strong`. |
| `Chip` (`filter · tag · genre`) | 3 genre-pill styles | Selectable variant with `aria-pressed`, ≥ caption size. |
| `Badge` / `Counter` | Count pills in tabs | — |
| `Avatar` | 4 different inline avatar blocks | Sizes 24/32/40/64/96/128, initials fallback, optional `frame` slot (§8.3). |
| `Skeleton` | "Loading…" text | Shape-matched to the real component. Shimmer is disabled for reduced motion. |
| `EmptyState` | "Nothing here yet." strings | Icon + title + body + optional CTA. |
| `ProgressBar` | 3 inline progress implementations | `role="progressbar"` + `aria-valuenow/max`, status color. |
| `Stat` | Stat tiles on home, dashboard, stats | Mono value + eyebrow label + optional delta. |
| `SectionHeader` | `SectionHeader` in `page.tsx` (local) | Index number, eyebrow, title, "see all" link. Promote to shared. |
| `PageHeader` | Every page's hand-built h1 block | Eyebrow, title, description, actions slot, optional tabs slot. |

### 7.3 Domain components

**`media/`**

| Component | Notes |
|---|---|
| `MediaCover` | Image + radius + inner border + placeholder. The only place cover `<Image>` is configured. |
| `MediaCard` | Variants: `poster` (grid), `compact` (horizontal scroll rows, replaces `AnimeCardSmall`), `row` (list), `hero` (featured). Takes an optional `entry` prop so it **doesn't fetch per card** (AnimeCard currently queries Supabase on menu open). |
| `QuickLog` | The ≤ 2-interaction logger: status menu + optional score. Used inside all `MediaCard` variants. Keyboard-accessible (today the trigger is `opacity-0` until hover, so it is invisible to touch and keyboard users). |
| `StatusPill` / `StatusDot` | Icon + label (dot only when the label is visible nearby). |
| `ScoreBadge` | `source: "global" \| "zukan" \| "user"` with distinct visuals (§3.5). |
| `RatingInput` | 10 segmented buttons (or 5 stars with halves, as a user preference). `role="radiogroup"`, ←/→ keys, clear button. Replaces `<input type="number">`. |
| `ProgressStepper` | `−` / value / `+` with a "set to…" popover. Replaces the range slider for long series (a 1000-episode slider is unusable). |
| `GenreChips`, `MediaMeta` (year · format · eps · status) | — |

**`list/`** — `ListEntryRow`, `ListGrid`, `ListToolbar` (search, sort, filter, density
toggle: grid / compact / table), `ListTabs` (status tabs with counts), `EntryEditor`
(full sheet: status, score, progress, dates, notes, rewatch count; dates and notes need
schema fields, see roadmap).

**`social/`** — `ReviewCard`, `ReviewComposer`, `CommentThread`, `PostCard`,
`ActivityItem` (one component, many verbs: logged / rated / reviewed / joined guild /
earned stamp), `FollowButton`, `UserChip` (avatar + name + optional role color),
`GuildBadge`, `ReactionBar`.

**`profile/`** — `ProfileBanner`, `AvatarFrame`, `ShowcaseShelf`, `AchievementStamp`,
`ProfileStats`, `TasteDNA` (genre radar / bar).

**`shell/`** — `Sidebar`, `MobileTabBar`, `CommandPalette` (⌘K global search),
`UserMenu`, `ThemeMenu`.

### 7.4 Component contract (every component)

- Typed props with explicit variants (no `className` soup for variants).
- States documented and visually covered: default · hover · focus-visible · active ·
  disabled · loading · empty · error.
- Uses only semantic/component tokens. It must work in both modes and every theme.
- Interactive elements meet the WCAG 2.2 minimum target size of 24×24px. On touch
  layouts the target is 44×44px.
- Ships with a usage example (a lightweight `/dev/ui` route in development, or Storybook
  later).

---

## 8. Customization & cosmetics

Customization is Zukan's Steam/Discord-style "flex". It follows these **guardrails**:

1. **Cosmetics are scoped.** A user's theme/banner/frame applies to *their profile page*
   and to their avatar wherever it appears. It never changes the visitor's app chrome.
2. **The viewer wins.** Viewer settings override cosmetics: reduced motion pauses
   animations, high-contrast mode drops textures, and *"Show others' profile themes"*
   (default on) falls back to the default theme.
3. **Legibility is enforced, not suggested.** Every theme and palette is validated
   against the contrast table in §3. Banners always get a scrim under text.
4. **Earned first, paid optional.** Most cosmetics unlock through activity:
   achievements, seasonal events and guild participation. A separate, clearly labelled
   **Supporter collection** can be bought. Paid items are cosmetic-only and follow the
   rules in §8.5.

### 8.1 Themes (structural, unlockable)

A theme is a bundle of token overrides. It is **not** only a color swap.

| Theme | Changes | Unlock (example) |
|---|---|---|
| `ink` (default) | Today's look | — |
| `paper` | Forces light mode, serif display font, no grain, thin rules instead of cards | Default (free) |
| `neon` | Dark-only, glow borders on hover, mono display, high-saturation palette | Log 50 currently-airing episodes in one season |
| `shoujo` | Soft radius (20px), pastel surfaces, script display face, petal texture | Complete 10 romance/shoujo titles |
| `brutalist` | 0 radius, 2px borders, no shadows, oversized type | Write 10 reviews |
| `manga-panel` | Halftone texture, panel-gutter card borders, B/W cover desaturate-on-rest | Complete 25 manga |
| `seasonal` (rotating) | Event-limited | Participate in the seasonal event |

Theme definition (static config, no DB needed to define one):

```ts
// src/lib/themes/registry.ts (proposed)
export interface ThemeDef {
  id: string;
  name: string;
  modes: ("dark" | "light")[];   // supported modes
  tokens: Partial<Record<TokenName, string>>;
  texture?: "grain" | "paper" | "halftone" | "none";
  displayFont?: string;           // next/font variable
  unlock?: UnlockRule;            // evaluated server-side
}
```

### 8.2 Profile banners

- **Aspect ratio** 3:1 (1500×500 upload, rendered 100% wide, 160px mobile / 240px desktop
  tall). Users set a **focal point** so the crop stays meaningful at every breakpoint.
- **Sources:** upload (Storage), pick a cover from your favorites (auto-blurred backdrop),
  or a generated pattern (palette gradient + Zukan seal motif). The last is the default,
  so no profile looks empty.
- **Legibility:** `--scrim-gradient` from transparent to `--color-bg` across the bottom
  60%. The name and avatar always sit on the scrim.
- **Animated banners** (unlockable) use a short muted loop or a CSS animation. They are
  paused for reduced motion and off-screen, and show a static poster frame first.

### 8.3 Avatar frames

- An SVG/PNG overlay rendered by `AvatarFrame` *around* `Avatar`, with a 12% bleed outside
  the avatar circle. The avatar's layout box does not change, so frames never shift layout.
- Shown at sizes ≥ 40px. Below that, only a 2px ring in the frame's key color.
- Frame families: **Stamps** (milestones), **Seasonal** (event), **Guild** (guild owners
  and moderators get their guild color ring), **Founder** (early users).
- Animated frames follow the same reduced-motion and off-screen rules as banners.

### 8.4 Other cosmetics (later)

Name color (from palette, contrast-checked), profile showcase layouts (pick which
shelves appear and in what order), stamp display case, and guild role colors.

### 8.5 Paid cosmetics guardrails

Decided 2026-11-29: cosmetics are earned plus optional paid. To keep that from becoming
pay-to-flex:

1. **Cosmetic only.** Paid items never affect rankings, feed placement, review
   visibility, guild permissions, limits or any feature.
2. **Earned items stay earned.** No item in the earned catalog is ever moved behind a
   price, and every theme *category* (structural, banner, frame) has free earnable
   options.
3. **No randomness.** No loot boxes, gacha or mystery packs. Every item has a fixed
   price and you see exactly what you get.
4. **Status isn't for sale.** Achievement stamps, milestone frames and the Founder frame
   cannot be bought. A frame that says "completed 100 anime" means the user did.
5. **Same quality bar.** Paid themes pass the same contrast validation, profile scoping
   and viewer-override rules as earned ones (§8 guardrails 1–3).
6. **Transparent labelling.** The cosmetics shelf shows *how* an item is obtained:
   earn path, event, or price. Paid items carry a small "Supporter" mark in that shelf
   only, not on the profile itself.

### 8.6 Data needed (future — **not part of this planning phase**)

No schema changes are made now. When implementation starts, cosmetics will need roughly:
a static catalog in code (`ThemeDef`, `FrameDef`, `BannerDef`), a `user_unlocks` table
(user, cosmetic id, unlocked_at, source), and `profiles.equipped` (jsonb: theme, palette,
banner, frame, focal point). Unlock rules should be evaluated server-side from existing
activity data. Purchased items use the same `user_unlocks` table with
`source = 'purchase'`, written only by a server-side payment webhook, never by the
client.

---

## 9. Accessibility standard

Target: **WCAG 2.2 AA** across the app.

| Area | Requirement | Current gap |
|---|---|---|
| Contrast | Text ≥ 4.5:1 (≥ 3:1 at ≥ 24px or bold ≥ 18.5px). UI boundaries ≥ 3:1 | White on vermilion is 3.29:1. Input borders are 1.3:1. |
| Keyboard | Everything operable by keyboard; logical order; no traps | Quick-add is hover-only; popovers ignore Escape; tabs lack arrow keys |
| Focus | `:focus-visible` ring always visible (2px accent + 2px offset), never removed | Inputs remove the outline and rely on a 3px 12%-alpha glow, which is too faint |
| Names | All icon-only controls labelled | Only 2 `aria-label`s exist in the codebase |
| Structure | One `h1` per page, landmarks (`nav`, `main`, `aside`), skip link | No skip link; profile section `h2`s are styled as eyebrows |
| Color | Never the sole carrier of meaning | Status dot on cards is color-only |
| Motion | Respect `prefers-reduced-motion`; no autoplay > 5s without controls | Mostly handled via `MotionConfig`, but CSS hover transforms need checking |
| Targets | ≥ 24px (WCAG 2.2), 44px on touch | +1 episode and status dots are small |
| Language | `lang="ja"` on Japanese titles | — |
| Live updates | Toasts and async results announced | Save messages are silent |
| Forms | Labels tied to inputs (`htmlFor`), errors via `aria-describedby` | `AddToListButton` labels aren't associated |

Add `eslint-plugin-jsx-a11y` and an axe check (Playwright) to CI once components are
migrated.

---

## 10. Voice & microcopy

- Friendly, brief, fan-literate. "Up Next", not "Planned Items".
- Use media-type-aware verbs everywhere (`getStatusLabels` already does this): *watch /
  read*, *episodes / chapters*.
- Empty states invite action: "Your backlog is empty — find something to watch."
- Errors are honest and actionable: keep the existing pattern of "the anime database
  may be rate-limiting… try again in a moment".
- Numbers in mono. Dates relative when < 7 days old ("3d ago"), absolute otherwise.

---

## 11. Governance

- Tokens live in `src/styles/tokens.css` (primitives + semantic) and are imported by
  `globals.css`. Theme overrides live in `src/styles/themes/*.css`.
- New colors or sizes need a token. Raw hex in components should fail lint (a simple grep
  rule in CI is enough to start).
- Any component change must be checked in **dark + light + one structural theme** and at
  **375px + 1280px** widths.
- This document is versioned. Breaking token renames get a migration note in the
  changelog section below.

### Changelog

- **v0.2 (2026-11-29):** decisions recorded: dark ink on-accent text (§3.3); earned plus
  optional paid cosmetics, with paid guardrails (§8, §8.5).
- **v0.1 (2026-11-29):** initial proposal based on a frontend audit of `main` @ `1f5a6ff`.
