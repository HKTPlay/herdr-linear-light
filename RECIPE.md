# Herdr Linear Light — Recipe

A bright, minimalist, pure-terminal Herdr layout inspired by Linear and Arc Light, pairing a high-signal nested conversation sidebar with rounded white terminal cards and a lightweight zero-LLM prompt timeline drawer.

![Preview](preview.png)

## Visual Design

- **Palette (`themes/linear-light.json`)**:
  - Unified chrome & canvas `#f4f5f8`, elevated white card surface `#ffffff`, 1px hairline border `#e6e8ee`, indigo accent `#4f46e5`, dark slate ink `#111827`.
  - Tuned light ANSI colors: `ansi[4]` `#2b4c7e` / `ansi[12]` `#334155` for calm inline code readability; `ansi[7]` `#f1f3f6` / `ansi[15]` `#f6f7f9` so `light-ansi` TUI prompt bars stay soft light gray.
- **Window Geometry (`layouts/linear-light.json`)**:
  - Borderless titlebar (`titlebar: "none"`, `traffic_lights: [12, 16]`), `298px` sidebar, `lone: true` framed terminal panes with `15px` corner radius, `1px` border (`#dce0e8` focus ring), `16px 20px` terminal padding, and subtle `1px` hover dividers.
  - Duplicate bottom `agents` list hidden by default; right-side collapsible `panel` stack contains `custom-files` and `timeline`.

## Included Mods

All customized mods use non-shipped names so Herdr updates never overwrite them:

1. **`mods/nested-tabs`** — Minimalist nested spaces & conversations sidebar:
   - Single-click anywhere on a project row to fold/unfold its tabs without switching the active terminal.
   - Denoised 6px dots (active accent / inactive gray) instead of colorful icons.
   - Parent-child conversation nesting persisted in `shared("tab.parents")`, with 1px vertical guide lines, gutter chevrons, folded-parent active highlight & status rollup, and drag-and-drop reparenting (with cycle guard).
   - Multi-pane tabs render in-place as side-by-side rounded pills (`[• pane1] [• pane2]`) with status indicators and tooltips.
   - Live CPU & memory usage per machine (`machine-usage.js`).
2. **`mods/timeline`** — Pure-terminal prompt timeline drawer:
   - Scans `hc read <terminal> --lines 10000` for user prompt rows (`❯` / `> `), works identically on local and remote SSH machines.
   - Bottom-anchored `terminal.scroll` jumping (accurate even when scrollback exceeds 10,000 lines, no top/bottom flicker).
   - Polls every 3s **only** when the window is active and the Timeline panel is visible.
3. **`mods/tabs-bar`** — Minimal top bar with `时间线` (Timeline) and `文件` (Files) drawer toggles (tab chips hidden by default since tabs live in the sidebar).
4. **`mods/custom-new-menu`** — Context-aware `+` menu supporting:
   - Child conversation creation (`tab.pendingParent`) and auto-expanding folded spaces (`space.autoExpand`).
   - Project-scoped worktree creation and `project-folder-picker` rooted at the clicked project's folder.
5. **`mods/project-folder-picker`** — Lightweight directory browser dialog working on both local and remote SSH machines, filtering dotfiles and supporting `~` expansion with a fallback home button.
6. **`mods/custom-files`** — Lazy file browser hiding `.`-prefixed dotfiles by default.
7. **`mods/custom-pane`** — Always-visible framed pane header with mouse-down propagation guard so split/zoom/close clicks are never swallowed by drag handles.

## Assumptions

- Requires **Herdr Desktop (`herdr-app`)** and **`herdr-core` (`hc`)**.
- `project-folder-picker` and `machine-usage.js` expect `python3` on local/remote hosts.
- No external LLM keys or background daemons required.
