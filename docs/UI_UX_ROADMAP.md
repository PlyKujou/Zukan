# Zukan UI/UX Roadmap

> Status: **Planning** — no code, schema or backend changes are made in this phase.
> Companion doc: [`DESIGN_SYSTEM.md`](./DESIGN_SYSTEM.md) (tokens, components, theming, a11y).
> Audit baseline: `main` @ `1f5a6ff` (2026-11-29).

Contents
1. [Frontend audit](#1-frontend-audit)
2. [Information architecture & navigation](#2-information-architecture--navigation)
3. [Page layouts](#3-page-layouts) — home · discovery · media details · profile · community feed · custom lists · personal dashboard
4. [Phased roadmap](#4-phased-roadmap)
5. [Backend dependencies](#5-backend-dependencies-flagged-not-in-scope-now)
6. [Success metrics](#6-success-metrics)
7. [Risks & open questions](#7-risks--open-questions)

---

## 1. Frontend audit

### 1.1 What's working (keep)

- **A distinct visual identity already exists.** "Zukan Ink" (warm blacks, vermilion,
  film grain, mono eyebrows) is more distinctive than most trackers. The design system
  builds on it rather than replacing it.
- **CSS-variable foundation** with a reserved `[data-theme]` slot and a Tailwind v4
  `@theme` bridge, ready for theming.
- **Motion is tasteful and accessible.** One easing curve, `MotionConfig
  reducedMotion="user"`, CSS stagger with a reduced-motion override, and shared-layout
  indicators for nav and tabs.
- **Media-type-aware copy.** `getStatusLabels()` switches Watching ↔ Reading.
- **Lucide everywhere** except guild icons.
- **Honest error copy** on search when providers rate-limit.

### 1.2 Findings

Severity: 🔴 high (accessibility or functional), 🟠 medium (consistency or UX), 🟡 low (polish).

#### Accessibility

| # | Sev | Finding | Evidence |
|---|---|---|---|
| A1 | 🔴 | Primary button text fails contrast: white on `#ff4e2a` is **3.29:1** (AA needs 4.5:1 for 14px). | `globals.css` `.btn-primary`; also active tabs in 4 places |
| A2 | 🔴 | Quick-add on cards is `opacity-0` until hover, so it is invisible and unreachable for touch and keyboard users. | `AnimeCard.tsx` |
| A3 | 🔴 | Only **2** `aria-label`s in the whole app. Icon-only controls (+1 episode, status dots, menu triggers) have no accessible name. | grep `aria-` |
| A4 | 🔴 | Popovers/menus don't close on Escape, don't move or return focus, and have no arrow-key navigation. | `AnimeCard`, `AddToListButton`, `QuickStatusButton`, `ThemeSwitcher` |
| A5 | 🟠 | Tabs have no `role="tablist"`/`aria-selected`/arrow keys. | `DashboardTabs`, recommendations, profile edit, search `TypeTabs` |
| A6 | 🟠 | Input focus removes the outline and uses a 12%-alpha glow. Input borders are 1.3:1 (needs 3:1). | `globals.css` input base |
| A7 | 🟠 | Text below a readable floor: eyebrows overridden to `0.5625rem` (≈8.4px) and genre chips at `text-[10px]`. | `page.tsx`, `MediaDetail`, profile |
| A8 | 🟠 | Card status is shown by a colored dot only. | `AnimeCard.tsx` |
| A9 | 🟠 | Form labels are not programmatically associated (`<label>` without `htmlFor`). | `AddToListButton` |
| A10 | 🟡 | No skip-to-content link; profile `h2`s are styled as tiny eyebrows, which flattens the visual hierarchy. | `layout.tsx`, profile page |

#### Consistency & component library

| # | Sev | Finding | Evidence |
|---|---|---|---|
| C1 | 🟠 | **465 inline `style={{}}` blocks** versus 34 token-based class usages. Tokens are referenced, but styling isn't reusable and themes can't change structure. | grep |
| C2 | 🟠 | **Duplicated status constants.** `STATUS_LABELS` / `STATUS_COLORS` are redefined in the profile page and `ActivityFeed` instead of imported from `lib/listStatus.ts`. Colors are hardcoded hex, so they can't adapt to light mode. | `profile/[username]/page.tsx`, `ActivityFeed.tsx` |
| C3 | 🟠 | **4 copy-pasted tab bars**, **3 genre-chip styles**, **3 progress-bar implementations**, **~4 avatar blocks**, **2 card components** (`AnimeCard`, local `AnimeCardSmall`). | — |
| C4 | 🟠 | 7 radius classes, 8 container widths and ~10 distinct shadow/scrim `rgba` values used ad hoc. | grep |
| C5 | 🟠 | Score provenance is unclear: MAL score (★) and Zukan score ("Z 7.8") sit side by side with no label. | `AnimeCard`, `MediaDetail` |
| C6 | 🟡 | Guild icons are emoji (`CreateGuildButton.tsx`), against the "no emoji UI" rule. | — |
| C7 | 🟡 | `Navbar.tsx` and `ThemeSwitcher.tsx` are dead code. ThemeSwitcher sets theme ids (`sakura`, `ocean`, …) that `globals.css` doesn't define. | — |
| C8 | 🟡 | `/` "Quick Links" duplicates the sidebar one scroll away. | `page.tsx` |

#### UX & functional gaps

| # | Sev | Finding | Evidence |
|---|---|---|---|
| U1 | 🔴 | **Profile shows anime only.** `list_entries` is filtered to `media_type = "anime"`, so manga lists, reviews and stats are invisible on profiles. The home dashboard is also anime-only. | profile page, `page.tsx` |
| U2 | 🟠 | **No loading, error or not-found UI.** There are no `loading.tsx` / `error.tsx` / `not-found.tsx` files, and client pages show plain "Loading…" text. Server pages with several sequential provider calls block with a blank screen. | `src/app` tree |
| U3 | 🟠 | **Rating entry is `<input type="number">`** and progress is a range slider. The slider is unusable for long series (e.g. 1000+ episodes) and both are awkward on mobile. | `AddToListButton` |
| U4 | 🟠 | **Discovery is a wall of ~15 identical carousels** (Top Rated, Popular, then 11 genre rows), each a separate provider call. It is monotonous and risks rate limits. | `search/page.tsx` L97–113 |
| U5 | 🟠 | **Navigation is fragmented.** "Search", "Season", "Match" and "Recs" are four sibling items for one job (finding something to watch). Logged-out users see only 4 nav items, with no route to community content beyond Guilds. | `Sidebar.tsx` |
| U6 | 🟠 | **No mobile primary nav.** Every destination on mobile is behind a hamburger, two taps away. | `Sidebar.tsx` |
| U7 | 🟠 | Optimistic updates without rollback or feedback. Writes in `AnimeCard.pick()` ignore errors, and there is no toast or undo for removal. | `AnimeCard.tsx` |
| U8 | 🟡 | Each card fetches the user's entry on menu open (N cards → N queries over a session) instead of receiving list state from the page. | `AnimeCard.tsx` |
| U9 | 🟡 | Media detail is a plain two-column page: no backdrop, relations, characters, trailer or "where to watch", and no friends' activity on the title. | `MediaDetail.tsx` |
| U10 | 🟡 | Profile layout puts 5 status lists in the right column as one long scroll, and achievements in the left column as 9 rows. There's no showcase or "taste" summary. | profile page |
| U11 | 🟡 | The mobile top bar hardcodes `rgba(11,9,8,0.85)`, so it will break in light mode. | `Sidebar.tsx` |

#### Responsive

- The sidebar → drawer pattern works. The drawer's focus behavior needs fixing (no trap,
  no Escape handling beyond the backdrop click).
- The season calendar uses a 7-column grid with horizontal scroll on mobile. An agenda
  (day list) view would serve mobile better.
- Horizontal scroll rows have no scroll-snap or arrow buttons on desktop, and no visible
  affordance that more content exists.
- The profile two-column grid collapses fine, but the header's 5 inline stats wrap
  awkwardly below 400px.

---

## 2. Information architecture & navigation

### 2.1 Proposed sitemap

New routes are additive. Existing URLs keep working: they stay where they are or redirect.

```
Home              /                         (landing when logged out, personal home when in)
Explore           /explore                  (new) hub: trending, seasonal, genres, tools
  ├ Search        /search?q=&type=          (existing — becomes the results view)
  ├ Season        /season                   (existing)
  ├ Match         /discover                 (existing swipe UI — URL unchanged)
  └ Recs          /recommendations          (existing)
Media             /anime/[id]  /manga/[id]  (existing)
Community         /community                feed: following · guilds · reviews · global
  ├ Activity      /activity                 (existing → becomes "Following" tab)
  ├ Guilds        /guilds, /guilds/[slug]   (existing)
  └ Reviews       /reviews                  (new, read-only index of existing review data)
Library           /dashboard                (existing; "My Lists")
  ├ Custom lists  /lists, /lists/[id]       (new, needs backend — see §5)
  └ Stats         /stats                    (existing)
Profile           /profile/[username]       (existing) + /watchlist (existing)
Settings          /settings                 (new; absorbs /profile/edit + appearance)
```

**Decided (Q1):** the new hub lives at `/explore`. Match keeps its existing `/discover`
URL, so **no existing URL changes and no redirects are needed**. In the UI, Match is
labelled "Match" and is reached from the Explore hub's Tools section and the command
palette.

### 2.2 Navigation model

**Desktop (≥ lg): left sidebar, 4 groups, max 9 items**

```
┌──────────────┐
│ ◉ Zukan      │
│ [⌘K Search…] │  ← global command palette (media, users, guilds)
│              │
│ ⌂ Home       │
│ ◎ Explore    │
│ ☰ Community  │
│              │
│ LIBRARY      │
│ ▤ My Lists   │
│ ▦ Stats      │
│              │
│ YOUR GUILDS  │  ← Discord-style: pinned guild icons with unread dots
│ ◆ Mecha Club │
│ ◆ Seinen …   │
│              │
│ ─────────    │
│ (avatar) Aria│  ← user menu: profile, settings, appearance, sign out
└──────────────┘
```

**Mobile (< lg): bottom tab bar + top bar**

```
┌─────────────────────────────┐
│ ◉ Zukan          🔍   (av)  │  top bar: search opens full-screen palette
├─────────────────────────────┤
│                             │
│          content            │
│                             │
├─────────────────────────────┤
│  ⌂     ◎      ＋     ☰    ▤ │  Home · Explore · Log · Community · Library
└─────────────────────────────┘
```

The center **＋ Log** button opens a sheet: search, then pick a title, then QuickLog. It
is the fastest path to the core action. The hamburger drawer goes away. Profile and
settings live under the avatar.

### 2.3 Global patterns

- **Command palette (⌘K / `/`):** media (anime and manga), users, guilds, plus actions
  ("Log episode for…", "Toggle theme").
- **QuickLog everywhere:** every media tile has a visible log affordance on touch, and
  on focus or hover on desktop.
- **Toasts with undo** for list writes.
- **Route-level skeletons** (`loading.tsx`) for every data page, plus `error.tsx` /
  `not-found.tsx`.

---

## 3. Page layouts

Wireframes are low-fidelity. `▢` = cover art, `[ ]` = button, `···` = horizontal scroll row.

### 3.1 Homepage

**Logged out — landing.** Goal: communicate "track + show off + talk" in one screen.

```
┌───────────────────────────────────────────────────────────────────────┐
│  HERO: collage of trending covers, slow parallax (static if reduced)  │
│  Your anime & manga, catalogued.                                      │
│  Track every episode. Earn your shelf. Find your people.              │
│  [ Start your Zukan ]   [ Browse trending → ]                         │
├───────────────────────────────────────────────────────────────────────┤
│  LIVE STRIP  12,402 episodes logged today · 381 reviews this week      │  ← real counts or omit
├───────────────────────────────────────────────────────────────────────┤
│  01 — TRACK        02 — SHOWCASE         03 — GUILDS                   │
│  (list UI shot)    (profile w/ banner,   (guild thread shot)           │
│                     frame, stamps)                                    │
├───────────────────────────────────────────────────────────────────────┤
│  Trending this week   ▢ ▢ ▢ ▢ ▢ ▢ ▢ ···                                │
│  Popular reviews      [card] [card] [card]                            │
├───────────────────────────────────────────────────────────────────────┤
│  CTA band: "Import from MyAnimeList in one click" [ Sign up ]         │  ← ImportPanel already exists
└───────────────────────────────────────────────────────────────────────┘
```

**Logged in — personal home.** Goal: resume in 1 tap, then social pull.

```
Desktop (default container, 2-col ≥ xl)
┌───────────────────────────────────────────────┬───────────────────────┐
│ Good evening, Aria.            [Anime|Manga]  │ THIS WEEK             │
│                                               │ 14 eps · 2 completed  │
│ 01 — CONTINUE                                 │ ▁▃▅▂▇▁▃ (daily bars)  │
│ ┌──────────────────┐┌──────────────────┐      ├───────────────────────┤
│ │▢ Frieren          ││▢ Dandadan        │      │ AIRING TODAY          │
│ │ ep 18/28 ███░ [+1]││ ep 6/12 ██░  [+1]│      │ 21:00 ▢ Frieren ep 19 │
│ └──────────────────┘└──────────────────┘      │ 23:30 ▢ Dandadan ep 7 │
│                                               ├───────────────────────┤
│ 02 — FROM PEOPLE YOU FOLLOW                   │ YOUR GUILDS           │
│ (av) kenji rated ▢ Monster ★9 · 2h            │ ◆ Mecha Club · 3 new  │
│ (av) mio reviewed ▢ Nana "…"   · 5h           │ ◆ Seinen Sundays      │
│ [ See all activity → ]                        │                       │
│                                               │                       │
│ 03 — UP NEXT (backlog)    ▢ ▢ ▢ ▢ ▢ ▢ ···     │                       │
│ 04 — BECAUSE YOU LIKE MYSTERY ▢ ▢ ▢ ▢ ···     │                       │
│ 05 — AIRING THIS SEASON   ▢ ▢ ▢ ▢ ▢ ···       │                       │
└───────────────────────────────────────────────┴───────────────────────┘
Mobile: right rail stacks after "Continue" as a compact "Airing today" strip.
```

Changes from today: an anime/manga toggle (U1), `[+1]` inline on Continue cards, the
friends feed promoted above recommendations, Quick Links removed (C8), "Airing today"
derived from season data, and the weekly stat replacing the 3 static stat tiles.

### 3.2 Discovery (`/explore`)

Goal: replace the 15-carousel wall (U4) with a browsable, filterable hub.

```
┌───────────────────────────────────────────────────────────────────────┐
│ Explore                                         [Anime | Manga]       │
│ [🔍 Search titles, studios, people…                         ]          │
│ Genre ▾  Year ▾  Season ▾  Format ▾  Status ▾  Sort: Trending ▾       │  ← filter chips, URL-synced
├───────────────────────────────────────────────────────────────────────┤
│ FEATURED (hero carousel, 1 at a time, backdrop + synopsis + QuickLog) │
├───────────────────────────────────────────────────────────────────────┤
│ Trending now           ▢ ▢ ▢ ▢ ▢ ▢ ▢ ···   (‹ › buttons, snap)         │
│ This season  [View calendar →]  ▢ ▢ ▢ ▢ ▢ ···                          │
├───────────────────────────────────────────────────────────────────────┤
│ BROWSE BY GENRE  (tile grid with cover-mosaic backgrounds)            │
│ [Action] [Romance] [Mystery] [Slice of Life] [Horror] [Sci-Fi] …      │
├───────────────────────────────────────────────────────────────────────┤
│ TOOLS                                                                 │
│ ┌ Match (/discover)┐ ┌ Recommendations ┐ ┌ Top 100 ────────┐          │
│ │ swipe to build   │ │ fan-written      │ │ all-time chart  │          │
│ │ your backlog     │ │ "if you liked…"  │ │                 │          │
│ └──────────────────┘ └──────────────────┘ └─────────────────┘          │
└───────────────────────────────────────────────────────────────────────┘
Results state (query or filters active): the hero and tools collapse into a
poster grid (2 / 3 / 4 / 6 columns) with a sticky filter bar and infinite scroll.
```

This cuts initial provider calls from ~15 to ~3 (featured, trending, season). Genre
rows load only on demand.

### 3.3 Media details (`/anime/[id]`, `/manga/[id]`)

```
┌───────────────────────────────────────────────────────────────────────┐
│ BACKDROP (blurred cover, scrim → bg)                                  │
│  ┌──────┐  Sousou no Frieren                                          │
│  │  ▢   │  葬送のフリーレン  (lang="ja")                                 │
│  │cover │  TV · 2023 · 28 eps · Finished · Madhouse                   │
│  └──────┘  ★ 9.3 global   ◉ 9.1 Zukan (412)   You: 10                 │
│            [ ✓ Watching ▾ ]  [ ep 18/28  − + ]  [ ♡ ]  [ ⋯ share ]    │  ← QuickLog + stepper
├───────────────────────────────────────────────────────────────────────┤
│ Tabs: Overview · Reviews (24) · Discussion · Characters · Relations   │  ← URL-synced (?tab=)
├───────────────────────────────────────────┬───────────────────────────┤
│ Synopsis (68ch, "more" toggle)            │ FRIENDS WHO LOGGED THIS   │
│ Genres / themes chips                     │ (av)(av)(av) +5           │
│                                           │ avg friend score 8.7      │
│ ZUKAN SCORE DISTRIBUTION  ▁▂▃▅▇█▆          ├───────────────────────────┤
│                                           │ DETAILS                   │
│ TOP REVIEWS  [card] [card]  [Write one]   │ Aired · Studio · Source   │
│                                           │ Rating · Duration         │
│ RELATIONS  ▢ Sequel ▢ Prequel ▢ Manga     ├───────────────────────────┤
│ RECOMMENDED BY FANS  ▢ ▢ ▢ ▢ ···          │ IN GUILDS                 │
│                                           │ ◆ Mecha Club discussing   │
└───────────────────────────────────────────┴───────────────────────────┘
Mobile: backdrop 200px, cover overlaps it at left, actions become a sticky
bottom bar ([Status ▾] [− 18/28 +]) while scrolling.
```

Characters, relations and trailers depend on what the media providers expose. Ship each
section only when the provider layer supports it (§5). Hide empty sections rather than
showing empty states.

### 3.4 User profile

Goal: Steam-style showcase plus Letterboxd-style taste, personalized by cosmetics.

```
┌───────────────────────────────────────────────────────────────────────┐
│ BANNER 3:1 (user upload / favorite cover / generated)  + scrim        │
│   ╭────╮                                                              │
│   │ av │◌ frame   Aria Tanaka  @aria   ◆ Mecha Club (owner)           │
│   ╰────╯         "Seinen enjoyer. Rewatching Monster yearly."         │
│                  412 logged · 8.1 avg · 1.2k followers · 300 following│
│                  [ Follow ]  [ ⋯ ]                    (owner: [Edit]) │
├───────────────────────────────────────────────────────────────────────┤
│ Tabs: Overview · Anime · Manga · Reviews · Lists · Activity           │
├───────────────────────────────────────────┬───────────────────────────┤
│ SHOWCASE — Top 4 (existing FavoriteSlots) │ TASTE DNA                 │
│ ▢ ▢ ▢ ▢                                   │ Mystery ███████           │
│                                           │ Seinen  █████             │
│ CURRENTLY WATCHING  ▢ 18/28  ▢ 6/12       │ Romance ███               │
│                                           ├───────────────────────────┤
│ RECENT ACTIVITY (diary style)             │ STAMPS  4/9               │
│ NOV 28  ▢ Monster        ★9   rewatch     │ (◎)(◎)(◎)(◎)( )( )         │
│ NOV 27  ▢ Nana           ★8   completed   │ [View all]                │
│                                           ├───────────────────────────┤
│ RECENT REVIEWS  [card] [card]             │ STATUS BREAKDOWN          │
│                                           │ ▇ Watching 6  ▇ Done 340  │
└───────────────────────────────────────────┴───────────────────────────┘
```

- The **Anime / Manga** tabs fix U1 and contain the full status lists (currently the long
  right column) with the shared `ListToolbar`.
- Owners can reorder or hide showcase shelves (later, cosmetics phase).
- Profile cosmetics (theme, palette, banner, frame) apply inside the profile container
  only (`DESIGN_SYSTEM.md` §8).
- Private lists show a lock-state empty view with the list counts hidden.

### 3.5 Community feed (`/community`)

Goal: unify Activity, guild posts and reviews into one Discord/Letterboxd hybrid.

```
┌──────────────┬────────────────────────────────────────┬───────────────┐
│ FEEDS        │ [ Following | Guilds | Reviews | All ] │ TRENDING      │
│ ● Following  │ ┌────────────────────────────────────┐ │ ▢ Dandadan    │
│ ○ Global     │ │ (av) kenji · 2h                    │ │   +312 logs   │
│              │ │ completed ▢ Monster  ★ 9           │ │ ▢ Frieren     │
│ YOUR GUILDS  │ │ [♥ 12] [💬 3]                       │ ├───────────────┤
│ ◆ Mecha Club │ ├────────────────────────────────────┤ │ SUGGESTED     │
│ ◆ Seinen …   │ │ ◆ Mecha Club · mio · 5h             │ │ (av) ren [+]  │
│ [+ Join]     │ │ "Gurren Lagann rewatch thread"      │ │ (av) yui [+]  │
│              │ │ 23 replies · last 4m ago            │ │               │
│              │ ├────────────────────────────────────┤ │               │
│              │ │ (av) yui reviewed ▢ Nana ★8         │ │               │
│              │ │ "The ending wrecked me…" [spoiler]  │ │               │
│              │ └────────────────────────────────────┘ │               │
└──────────────┴────────────────────────────────────────┴───────────────┘
Narrow container for the feed column (680px). Mobile: the left rail becomes the tab
row; the right rail moves to the end of the feed.
```

Consecutive list updates by the same user are **grouped**: "kenji logged 5 episodes of
Frieren" instead of five rows. Reactions and reply counts need backend support (§5).
Ship v1 with existing data only (list updates, reviews, guild posts).

### 3.6 Custom lists (`/lists`, `/lists/[id]`) — new feature

Letterboxd-style curated lists ("Best 2000s mecha", "Gateway anime for friends"),
distinct from the five status lists.

```
/lists/[id]
┌───────────────────────────────────────────────────────────────────────┐
│ ▢▢▢▢ (cover mosaic header)                                            │
│ Gateway anime for friends            by (av) aria · 24 titles · ♥ 88  │
│ "Start here if you've never watched anime."                           │
│ [ ♥ Like ] [ ⧉ Clone ] [ Share ]     owner: [ Edit ] [ Reorder ]      │
├───────────────────────────────────────────────────────────────────────┤
│ View: [Grid | Ranked | Notes]       You've seen 9/24 ██████░░░░ 38%   │
│                                                                       │
│ Ranked view:                                                          │
│ 01  ▢ Cowboy Bebop     "Perfect first show — jazz, space, vibes."  ✓  │
│ 02  ▢ Death Note       "Short, addictive."                         ✓  │
│ 03  ▢ Mob Psycho 100   …                                              │
└───────────────────────────────────────────────────────────────────────┘
/lists → grid of list cards (mosaic + title + count + likes), filter by Popular/New/Following.
```

"You've seen X/Y" reuses the existing `list_entries`. Lists themselves need new tables
(§5). Design and build the UI behind a flag after the backend is approved.

### 3.7 Personal dashboard (`/dashboard`, "My Lists")

Goal: an AniList-grade list manager with density options and fast editing.

```
┌───────────────────────────────────────────────────────────────────────┐
│ My Lists                    [Anime | Manga]        [Import] [Export]  │
│ ┌ Watching 6 ┐┌ Completed 340 ┐┌ Planned 52 ┐┌ On Hold 4 ┐┌ Dropped 9 ┐│  ← status tabs, status-colored indicator
├───────────────────────────────────────────────────────────────────────┤
│ [🔍 Filter this list]  Genre ▾  Year ▾  Sort: Updated ▾   [▦ ▤ ☰]     │  ← grid · compact · table density
├───────────────────────────────────────────────────────────────────────┤
│ TABLE density (desktop default for power users):                      │
│  ▢ Title             Progress        Score   Type  Updated            │
│  ▢ Frieren           18/28 [− +]     10 ▾    TV    2h                 │
│  ▢ Dandadan           6/12 [− +]     —  ▾    TV    1d                 │
│ (row click → EntryEditor side sheet: status, score, progress,         │
│  dates*, notes*, rewatches*)                       *needs schema      │
│                                                                       │
│ Multi-select → bulk bar: [Move to ▾] [Set score ▾] [Remove]           │
└───────────────────────────────────────────────────────────────────────┘
Mobile: compact rows by default; swipe right = +1, swipe left = status menu
(with visible button alternatives for accessibility).
```

The stats tiles currently at the top move to `/stats` and a single summary line.
Import and Export panels move into a dialog.

---

## 4. Phased roadmap

Each phase is shippable on its own and **preserves existing behavior**. Phases 0–3 are
frontend-only. Phases 4–5 need backend work, approved separately.

### Phase 0 — Foundations (frontend-only, no visual change)

| Deliverable | Acceptance |
|---|---|
| `src/styles/tokens.css` with primitives + semantic tokens; current values mapped 1:1 | Screenshots of 10 key pages are pixel-identical before and after |
| Tailwind `@theme inline` bridge (utilities such as `bg-surface`, `text-muted`) | — |
| `lib/listStatus.ts` becomes the single source; `STATUS_COLORS` returns `var(--color-status-*)` | Duplicates in profile page and `ActivityFeed` removed |
| `ui/` primitives: Button, IconButton, Tabs, Menu/Popover, Dialog/Sheet, Toast, Skeleton, EmptyState, ProgressBar, Avatar, Chip | `/dev/ui` route renders every state |
| Delete dead `Navbar.tsx`; park `ThemeSwitcher.tsx` | — |
| Add `eslint-plugin-jsx-a11y` (warn mode) | — |

### Phase 1 — Accessibility & consistency pass

| Deliverable | Fixes |
|---|---|
| On-accent text color, `border-strong` for inputs, restored focus ring | A1, A6 |
| Migrate the 4 tab bars to `Tabs`; menus to `Menu` (Escape, focus, arrows) | A4, A5, C3 |
| Visible/focusable QuickLog on cards; status icon + label | A2, A8 |
| Labels on all icon buttons; `htmlFor` on labels; skip link; heading hierarchy | A3, A9, A10 |
| Type floor (no text < 0.6875rem) | A7 |
| `loading.tsx` / `error.tsx` / `not-found.tsx` for every route group; skeletons replace "Loading…" | U2 |
| Toast + undo for list writes; error handling and rollback on optimistic updates | U7 |
| `RatingInput` + `ProgressStepper` replace the number input and slider | U3 |
| Score provenance labels (global / Zukan / you) | C5 |
| Replace emoji guild icons with a lucide-glyph + color picker (existing emoji still render) | C6 |

Exit criteria: axe reports 0 serious/critical issues on the 10 key pages, full keyboard
walkthrough of log → rate → review, and Lighthouse a11y ≥ 95.

### Phase 2 — Shell, navigation & light mode

- New sidebar grouping, ⌘K command palette, mobile bottom tab bar with ＋ Log sheet.
- Light "Paper" mode with a cookie-persisted `data-mode` and `system` support, with no
  flash. The mobile top bar and every hardcoded `rgba` move to tokens (U11).
- Page containers (`narrow / default / wide / bleed`) and the `PageHeader` component
  across all pages.
- Appearance settings at `/settings/appearance` (mode, palette). Stored in a cookie
  until profile sync exists.

### Phase 3 — Page redesigns (frontend-only, existing data)

Order is by impact and risk:

1. **Media details** (§3.3): backdrop, tabs, sticky mobile actions, score distribution
   (from existing reviews), friends who logged this (existing follows + entries).
2. **Personal dashboard** (§3.7): density toggle, table view, EntryEditor sheet (existing
   fields only), bulk actions.
3. **Profile** (§3.4): banner area with a generated default, Anime/Manga tabs (fixes U1),
   Taste DNA from favorite genres and entries, stamps restyle.
4. **Home** (§3.1): logged-in rewrite, landing refresh.
5. **Explore hub** at `/explore` (§3.2): filters, genre tiles, lazy rows (fixes U4). The sidebar's Search/Season/Match/Recs items collapse into one "Explore" entry.
6. **Community feed** (§3.5) v1: merge activity + guild posts + reviews with grouping.
7. Season calendar: agenda view on mobile.

### Phase 4a — Earned customization (needs backend, §5)

- Palettes (including the custom-color OKLCH clamp) synced to the profile.
- Profile banners (upload, focal point, scrim) and avatar frames.
- Structural themes (`paper`, `neon`, `shoujo`, `brutalist`, `manga-panel`) via the theme
  registry, and an unlock engine driven by existing activity data.
- "Show others' profile themes" viewer setting.

### Phase 4b — Optional paid cosmetics (needs backend + payments, §5)

Ships only after 4a is live and the earned catalog is substantial, so paid items add to
the system rather than define it. Follows the guardrails in `DESIGN_SYSTEM.md` §8.5.

- A separate **Supporter collection** of cosmetic-only items (themes, frames, banners).
- A cosmetics "shelf" in settings showing earned, owned and locked items, with the earn
  path or price clearly stated for each.
- Purchase flow, receipts and entitlement sync. The payment provider is chosen when this
  phase is scoped.

### Phase 5 — Social expansion (needs backend, §5)

- Custom lists (§3.6).
- Reactions and replies on feed items; review likes.
- Guild sidebar with unread indicators, role colors and member presence.
- Entry dates, notes and rewatch count in EntryEditor.

---

## 5. Backend dependencies (flagged, not in scope now)

Nothing below is changed in this planning phase. Listed so later work can be scoped.

| Feature | Needs |
|---|---|
| Cross-device appearance settings | `profiles` field(s) for mode/palette/theme |
| Banners, frames, themes, unlocks | Storage bucket for banners; `user_unlocks` table; `profiles.equipped` jsonb; server-side unlock evaluation |
| Paid cosmetics (Phase 4b) | Payment provider integration, webhook-driven entitlements written into `user_unlocks` (source = `purchase`), refund handling |
| Custom lists | `lists` + `list_items` (+ `list_likes`) tables with RLS |
| Reactions / replies / review likes | `reactions` table (polymorphic target) and reply threading |
| Guild unread / presence | Per-member last-read timestamp; optional Supabase Realtime |
| Entry dates, notes, rewatches | Columns on `list_entries` (already listed as TODO in project notes) |
| Characters, relations, trailers, studios | Extending `MediaProvider` in `src/lib/media/` per provider |
| Live landing stats | An aggregate query or a cached counter |

---

## 6. Success metrics

| Metric | Baseline (measure first) | Target |
|---|---|---|
| Time from card to logged status | 3 interactions (hover → open → pick) | ≤ 2, including touch |
| Lighthouse accessibility (key pages) | measure | ≥ 95 |
| axe serious/critical issues | measure | 0 |
| Inline `style={{}}` count | 465 | < 60 (dynamic values only) |
| Hardcoded hex/rgba in components | ~40 | 0 outside token files |
| Provider calls on discovery first load | ~15 | ≤ 3 |
| Mobile weekly active loggers | measure | +20% after Phase 2 |
| Profiles with a customized banner/theme | 0 | 30% of active users after Phase 4 |

---

## 7. Risks & open questions

**Risks**

- *Regression during migration.* Mitigate with Phase 0's pixel-identical gate and
  migrating one component family per PR.
- *Cosmetics hurting legibility.* Mitigate with enforced contrast validation, profile
  scoping and the viewer override.
- *Provider limits.* Richer detail and discovery pages increase API calls. The
  media-catalog work on `feat/media-catalog` (a local DB cache via the cron sync) should
  land before Phase 3 items 1 and 5.
- *Local dev performance.* The project notes say `next dev` struggles on the current
  machine. Visual-regression screenshots may need to run in CI or Vercel previews.

**Decided (2026-11-29)**

- **Q1 → Hub at `/explore`.** Match stays at `/discover`; no URL changes.
- **Q2 → Dark ink text on bright vermilion.** `--color-on-accent: #140a06` in dark mode
  (5.9:1); the fill stays `#ff4e2a`. Light mode keeps white on `#c4351a`.
- **Q3 → Earned plus optional paid.** Most cosmetics are earned through activity; a
  separate cosmetic-only Supporter collection can be bought (Phase 4b).

**Open questions**

- **Q4:** Default star display: 10-point segments (matches MAL import) or 5 stars with
  halves (Letterboxd-like)? The proposal is a user preference with 10-point as default.
- **Q5:** Should guilds get real-time chat (Discord-like), or stay as async threads?
