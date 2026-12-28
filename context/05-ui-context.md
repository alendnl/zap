# 05. UI context

A calm tool for people who code for hours: neutral surfaces, one green accent, dense but readable. Dark is the default, light is equally supported.

## Colours

Defined as CSS variables in `ZAP-FE/src/app/globals.css`. Use the variables or their Tailwind names, never a hex value in a component.

| Token | Dark: Soft Dusk + Mint | Light: Warm Alabaster Paper | For |
|---|---|---|---|
| `--bg` | `#1a1b1f` | `#f7f6f2` | Page |
| `--bg-elevated` | `#222329` | `#ffffff` | Headers, sidebars, dialogs |
| `--surface` | `#26272e` | `#ffffff` | Cards, tables |
| `--surface-hover` | `#2f3039` | `#f2f0eb` | Hover, active row |
| `--inset` | `#15161a` | `#efede7` | Editor, inputs, console |
| `--border` | white, 11% | near black, 10% | Thin lines |
| `--ink` | `#f4f5f7` | `#141416` | Text |
| `--muted` | `#aaadb8` | `#55555e` | Secondary text |
| `--accent` | `#34d399` | `#047857` | Main action, active state |
| `--accent-ink` | `#082017` | `#ffffff` | Text on the accent |

| Meaning | Token | Used for |
|---|---|---|
| Good | `--easy` | Easy, accepted, solved |
| Careful | `--med` | Medium, time limit, warnings |
| Bad | `--hard` | Hard, wrong answer, errors |
| Neutral news | `--info` | Queued, running |

Each has a soft background, such as `--easy-bg`. Styles and labels of verdicts, difficulty and status come from `src/config/statusStyles.ts`.

## Type

IBM Plex Sans for text, JetBrains Mono for code, numbers in consoles, and code-like labels. Both are loaded in `src/app/layout.tsx`.

## Building blocks

Look here before you build something new:

- `src/components/ui/`: `Button`, `Badge`, `Modal`, `Drawer`, `ConfirmDialog`, `EmptyState`, `PaginationBar`, `ToastProvider` (`useToast`).
- `src/components/layout/`: `AppTopNav` for students, 54 px high; `AdminShell` for admins, a sidebar that folds and a 52 px bar.
- `src/components/editor/MonacoCodeEditor`: the only editor, with the themes `zap-dusk` and `zap-paper`.
- `cn()` from `src/lib/cn` to join classes. Icons from `lucide-react`.

## Behaviour

- **Every view has four states**: loading, empty, error, content. An error says what the person can do.
- **Lists show 10 items a page**, with `PaginationBar`.
- **Below 768 px** split panes become tabs. The editor stays mounted, so code and undo history survive.
- **Keyboard**: Ctrl or Cmd + Enter runs, Ctrl or Cmd + Alt + Enter submits, Escape closes dialogs. Focus is always visible.
- **Ask before something is lost**, with `ConfirmDialog`, never `window.confirm`.
- **While code is judged**, say what is happening. A long wait is not an error.
- **Check both themes and a phone width** before you call a page done.

## Words on the page

Short and plain: many students read English as a second language. Say what happened and what to do next. No blame, no jargon, no internal names like "executor".
