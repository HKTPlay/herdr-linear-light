# Herdr Linear Light

A clean, minimalist **Linear / Arc Light** layout and mod suite for [Herdr](https://herdr.dev) (`herdr-app`), designed for pure-terminal multi-agent workflows across local and remote SSH machines.

![Herdr Linear Light Preview](preview.png)

## Highlights

- **Linear Light Theme (`themes/linear-light.json`)**: Soft ice-gray chrome (`#f4f5f8`), crisp white floating terminal cards (`#ffffff`, `15px` radius, `1px` border), indigo accent (`#4f46e5`), and a tuned light-mode ANSI palette (`ansi[4]` slate blue for inline code, `ansi[7]` soft `#f1f3f6` for Claude Code `light-ansi` user prompt bars).
- **Minimalist Nested Sidebar (`mods/nested-tabs`)**:
  - Denoised 6px status dots (active indigo / inactive muted gray) instead of noisy colored badges.
  - Click anywhere on a project row to smoothly expand/collapse its conversations.
  - **Parent-child conversation tree** with vertical guide lines, gutter fold chevrons, folded-parent active highlight & status rollup, and cross-level drag-and-drop reparenting.
  - **Shell-free inline split-pane pills**: Multi-pane tabs render side-by-side rounded pills directly in place—no redundant wrapper row.
  - Live per-machine CPU & memory usage in machine headers.
- **Zero-LLM Prompt Timeline (`mods/timeline`)**: Lightweight right-side drawer that scans `hc read <terminal> --lines 10000` (works on both local and remote SSH machines) to list your `1..N` prompts and jump directly via bottom-anchored `terminal.scroll`. Zero background polling when hidden.
- **Project-Scoped New Menu & Remote Folder Picker (`mods/custom-new-menu`, `mods/project-folder-picker`)**:
  - Supports creating child conversations (`+` on any tab) and opening new projects rooted at the current project's folder on either local or remote SSH machines.
- **Upgrade-Safe Packaging**: Every customized mod uses an independent name (`nested-tabs`, `tabs-bar`, `timeline`, `custom-new-menu`, `custom-files`, `custom-pane`, `project-folder-picker`), so Herdr desktop updates never overwrite your setup.

---

## Quick Install

### One-line install (macOS / Linux)

```bash
git clone https://github.com/HKTPlay/herdr-linear-light.git /tmp/herdr-linear-light \
  && bash /tmp/herdr-linear-light/install.sh \
  && rm -rf /tmp/herdr-linear-light
```

### Manual install

Copy `layouts/`, `themes/`, and `mods/` into `~/.config/herdr-app/`:

```bash
cp layouts/linear-light.json ~/.config/herdr-app/layouts/
cp themes/linear-light.json ~/.config/herdr-app/themes/
cp -R mods/* ~/.config/herdr-app/mods/
```

Then switch layout in Herdr via `Cmd+Shift+L` (or Command Palette → Switch Layout) and select **`linear-light`**.

### Recommended `settings.json`

```json
{
  "zoom": 1,
  "font_size": 14,
  "font_weight": 400,
  "terminal_line_height": 1.35,
  "minimum_contrast": 1.3
}
```

> Tip for Claude Code users: run `/theme` and pick **`light-ansi`** so prompt bars match the soft `#f1f3f6` light card palette.

---

## 中文说明

一套为 [Herdr 桌面版（`herdr-app`）](https://herdr.dev) 打造的极简浅色（Linear Light）纯终端布局与插件套件，完整支持本机 + 远端 SSH 开发机多 Agent 协同：

- **浅色卡片视觉**：冰灰底色 `#f4f5f8` + 纯白圆角终端卡片 `#ffffff` + 低饱和浅色 ANSI 配色（适配 Claude Code `light-ansi`）。
- **增强侧边栏（`nested-tabs`）**：整行单击丝滑展开/收起项目、父子对话树与竖向引导线、无壳内联多分屏胶囊、折叠态高亮与状态冒泡、跨级拖拽整理。
- **轻量提问时间线（`timeline`）**：零 LLM 调用，基于 `hc read` 提取 `1..N` 轮提问并一键定位，兼容远端开发机，面板隐藏时零后台轮询。
- **远端项目目录选择器（`project-folder-picker`）**：支持以当前项目为根目录在本机或远端机器上浏览并新建项目。
- **升级防覆盖**：所有改动均以独立自定义 mod 名打包，Herdr 客户端升级不会覆写配置。

## Credits & License

- Built on top of [Herdr](https://herdr.dev)'s official layout & mod system.
- Agent session metadata scripts (`claude-info.py`, `codex-info.py`, `subagents.sh`) in `mods/nested-tabs/` originate from Over9k (MIT, see `mods/nested-tabs/LICENSE-over9k`).
- Released under the [MIT License](LICENSE).
