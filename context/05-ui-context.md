# 05. UI & Design Context: ZAP Platform

## 1. Aesthetic Direction & Design Philosophy
ZAP is a developer-focused technical interview and competitive programming environment built around:
- **Soft Dusk + Mint Dark Theme (Default)**: Subtle neutral charcoal (`#1a1b1f` / `#26272e`) with zero navy-blue glare, paired with crisp Emerald Mint (`#34d399`) primary actions and readable neutral metadata (`#aaadb8`).
- **Warm Alabaster Paper Light Theme**: High-contrast warm daylight surfaces (`#f7f6f2` / `#ffffff`) with deep forest emerald (`#047857`) accents and WCAG-compliant muted ink (`#55555e`).
- **Modular Loose Coupling**: Feature slices (`src/features/{auth,catalog,workspace,compiler,contest,admin}`) compose plug-and-play primitives (`src/components/{ui,layout,editor}`) and shared hooks (`src/hooks/`).
- **Adjustable IDE Split Panes**: All coding surfaces (Practice IDE, Standalone Compiler, Contest Coding) preserve live-draggable horizontal & vertical `ResizableSplitPane` dividers with `splitPaneMath.ts` clamping and mobile visibility preservation.

---

## 2. Design Tokens & Theme Palettes

### 2.1 CSS Variables (`globals.css`)

| Token | Light Theme (`Warm Paper`) | Dark Theme (`Soft Dusk + Mint`, Default) | Usage |
|---|---|---|---|
| `--bg` | `#f7f6f2` | `#1a1b1f` | Page canvas background |
| `--bg-elevated` | `#ffffff` | `#222329` | Headers, sidebars, modals, drawers |
| `--surface` | `#ffffff` | `#26272e` | Cards, panels, tables |
| `--surface-hover` | `#f2f0eb` | `#2f3039` | Hover rows and active nav fills |
| `--inset` | `#efede7` | `#15161a` | Code editor canvas, inputs, console |
| `--border` | `rgba(17, 17, 19, 0.10)` | `rgba(255, 255, 255, 0.11)` | Crisp 1px panel/table hairlines |
| `--ink` | `#141416` | `#f4f5f7` | Primary text color |
| `--muted` | `#55555e` | `#aaadb8` | Secondary copy, metadata |
| `--accent` | `#047857` | `#34d399` | Primary buttons, active indicators |
| `--accent-ink` | `#ffffff` | `#082017` | Text inside `--accent` buttons |

### 2.2 Status & Verdict Variables (`statusStyles.ts`)

| Verdict / Difficulty | CSS Variables | Dark / Light Accent | Usage |
|---|---|---|---|
| **Easy / Accepted** | `--easy` / `--easy-bg` | `#34d399` / `#047857` | Solved indicators, `ACCEPTED`, `Easy` |
| **Medium / TLE / Warning** | `--med` / `--med-bg` | `#fbbf24` / `#b45309` | Attempted indicators, `TIME_LIMIT_EXCEEDED`, `Medium` |
| **Hard / WA / Error** | `--hard` / `--hard-bg` | `#fb7185` / `#be123c` | `WRONG_ANSWER`, `COMPILE_ERROR`, `Hard` |
| **Running / Info** | `--info` / `--info-bg` | `#38bdf8` / `#0284c7` | `QUEUED`, `RUNNING`, informational badges |

---

## 3. Typography & Font Hierarchy (`layout.tsx` via `next/font/google`)

- **UI / Headings / Prose**: `"IBM Plex Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`
- **Code / Editor / Console / Badges**: `"JetBrains Mono", "SF Mono", Menlo, Consolas, monospace`

---

## 4. Layout & Navigation Architecture

### 4.1 Student Navigation (`AppTopNav`)
- Single `54px` header featuring always-visible ZAP mark, underline tabs configured by `src/config/tabs.ts`, single `Admin Console` button (when authorized via `adminApi.checkAdmin`), theme toggle, profile menu, and full mobile slide-over drawer.

### 4.2 Admin Navigation (`AdminShell`)
- Persistent collapsible left sidebar (`224px` desktop, `64px` tablet icon-rail, mobile drawer) paired with a slim `52px` breadcrumb bar and pinned footer (`Student Arena`, `ThemeToggle`, `Sign Out`), eliminating multi-row header clutter.

### 4.3 Monaco Editor Integration (`MonacoCodeEditor`)
- Embedded via `@monaco-editor/react` with synchronized custom themes (`zap-dusk` `#15161a` in dark mode, `zap-paper` `#efede7` in light mode).
- Built-in toolbar controls: filename display, font-size adjust (`-/+`), word-wrap toggle, and optional copy/paste interception.
- Integrated language modes defined in `src/config/languages.ts`: `python`, `node`, `java`, `cpp`, `c`.

---

## 5. Frontend UX & Accessibility Standards
- **Keyboard Shortcuts**:
  - `Ctrl + Enter` (or `Cmd + Enter`): Trigger **Run Code**.
  - `Ctrl + Alt + Enter` (or `Cmd + Alt + Enter`): Trigger **Submit Solution**.
  - `Escape`: Closes `Modal`, `Drawer`, `ConfirmDialog`, and popovers.
- **Responsive Degrade**: Split panes smoothly stack into tab views on viewports under `768px` while keeping Monaco mounted via CSS visibility so code/undo state persists.
- **Scrollbar Styling**: Sleek `6px` theme-aware scrollbars (`globals.css`) plus `.no-scrollbar` utility for horizontal tab strips.
