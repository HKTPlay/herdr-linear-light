import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, spaces, panes, knownAgents, run, openOverlay, closeOverlay, props, window, keys, shared, setShared } from "herdr";

// The last agents each machine reported, shown at once while knownAgents() checks again.
const KNOWN = "new-menu.agents";

function shortcut(name) {
  const k = keys().find(b => b.section === "global" && b.action === name);
  if (!k?.keys.trim()) return "";
  const mac = window()?.platform === "macos";
  const names = mac ? { ctrl: "⌃", alt: "⌥", shift: "⇧", cmd: "⌘", fn: "fn" } : { ctrl: "Ctrl", alt: "Alt", shift: "Shift", cmd: "Super", fn: "Fn" };
  const alias = { secondary: mac ? "cmd" : "ctrl", super: "cmd", win: "cmd" };
  return k.keys.trim().split(/\s+/).map(stroke => {
    const parts = stroke.split("-");
    let key = parts.pop();
    if (key === "") { key = "-"; parts.pop(); }
    const held = new Set(parts.map(m => alias[m.toLowerCase()] ?? m.toLowerCase()));
    if (/^[A-Z]$/.test(key)) held.add("shift");
    const label = key.length === 1 ? key.toUpperCase() : key[0].toUpperCase() + key.slice(1).toLowerCase();
    return [...Object.keys(names).filter(m => held.has(m)).map(m => names[m]), label].join(mac ? "" : "+");
  }).join(" ");
}

export default class NewMenu extends View {
  init(_props, cx) {
    const p = props() ?? {};
    const space = (p.space ? spaces().find(s => s.id === p.space) : null) ?? spaces().find(s => s.active);
    const machine = (p.machine || undefined) ?? space?.machine;
    const where = machine ?? "";
    this.agents = shared(KNOWN)?.[where] ?? [];
    this.handle = cx.focus_handle();
    this.handle.focus();
    cx.spawn(async cx => {
      try {
        this.agents = await knownAgents({ on: machine });
        setShared(KNOWN, { ...shared(KNOWN), [where]: this.agents });
      }
      catch { this.failed = true; }
      cx.notify();
    });
  }
  spawnTab(space, parentId, opts) {
    if (space) {
      setShared("space.autoExpand", { space: space.id, at: Date.now() });
    }
    if (parentId && space) {
      setShared("tab.pendingParent", {
        space: space.id,
        parent: parentId,
        known: (space.tabs ?? []).map(t => t.id),
        at: Date.now()
      });
    }
    run("tab.new", { ...opts, space: space?.id });
  }
  row(id, icon, name, action, hint = "", enabled = true) {
    const t = theme();
    return h_flex().id(id).h(31).px(9).gap(10).rounded(7).items_center().flex_none()
      .text_color(enabled ? t.foreground : t.dim).when(enabled, el => el.hover(s => s.bg(t.selected)))
      .on_click(() => { if (enabled) { closeOverlay(props().overlay); action(); } })
      .child(icon).child(div().flex_1().child(name)).child(div().text_size(11).text_color(t.dim).child(hint));
  }
  render() {
    const t = theme();
    const p = props() ?? {};
    const parentId = p.parent ?? null;
    const parentName = p.parentName ?? "";
    const space = (p.space ? spaces().find(s => s.id === p.space) : null) ?? spaces().find(s => s.active);
    const installed = this.agents.filter(a => a.installed);
    const choices = this.failed ? installed : [...installed, ...this.agents.filter(a => !a.installed).slice(0, 2)];
    const baseH = parentId ? 96 : 167;
    return v_flex().min_h(0).w_full().h(Math.min(491, baseH + Math.max(1, choices.length + (this.failed ? 1 : 0)) * 31)).bg(t.popover).p(5).text_size(12.8)
      .id("new-menu").track_focus(this.handle)
      .on_key_down((e) => {
        if (e.modifiers.control || e.modifiers.platform || e.modifiers.alt) return;
        const agent = /^[1-9]$/.test(e.key) ? installed[Number(e.key) - 1] : null;
        if (!agent) return;
        closeOverlay(props().overlay);
        this.spawnTab(space, parentId, { name: agent.name, argv: agent.run });
      })
      .when(Boolean(parentId), el => el.child(div().px(9).pt(4).pb(6).text_size(11).text_color(t.dim).truncate().child(`新建子对话 · ${parentName || "当前会话"}`)))
      .child(this.row("terminal", svg("icons/shell.svg").size(14), parentId ? "子终端" : "终端", () => this.spawnTab(space, parentId, {}), parentId ? "" : shortcut("tab.new")))
      .child(div().px(9).pt(8).pb(4).text_size(11).text_color(t.dim).child(parentId ? "启动子智能体" : "启动智能体"))
      .child(v_flex().flex_1().min_h(0).overflow_y_scrollbar()
        .children(choices.map((a, i) => this.row(a.key, a.tint ? svg(a.icon).size(14).text_color(t.foreground) : image(a.icon).size(14), a.name,
          () => this.spawnTab(space, parentId, { name: a.name, argv: a.run }), a.installed ? (i < 9 ? String(i + 1) : "") : "未安装", a.installed)))
        .when(this.failed || this.agents.length === 0, el => el.child(div().px(9).py(6).text_color(t.dim).child(this.failed ? "无法检查已安装的智能体" : "正在检查已安装的智能体…"))))
      .when(!parentId, el => {
        const spaceTabs = new Set((space?.tabs ?? []).map(t => t.id));
        const ps = panes();
        const worktreeFolder = ps.find(x => spaceTabs.has(x.tab) && x.focused)?.cwd
          || ps.find(x => spaceTabs.has(x.tab) && x.cwd)?.cwd
          || p.folder || space?.folder;
        return el
          .child(div().h(1).mx(4).my(5).bg(t.border))
          .child(this.row("space", div().w(14).child("+"), "新建项目", () => {
            const root = p.folder || space?.folder || "";
            const machine = p.machine ?? space?.machine ?? "";
            openOverlay({ mod: "project-folder-picker", kind: "dialog", width: 520, height: 450, props: { machine, root } });
          }))
          .child(this.row("worktree", svg("mods/workspace-chrome/branch.svg").size(14), "新建 worktree…", () => openOverlay({ mod: "worktree", kind: "dialog", width: 460, height: 280, props: { space: space?.id, folder: worktreeFolder, action: "new" } }), "", Boolean(space)))
          .child(this.row("worktree-open", svg("mods/workspace-chrome/branch.svg").size(14), "打开 worktree…", () => openOverlay({ mod: "worktree", kind: "dialog", width: 560, height: 480, props: { space: space?.id, folder: worktreeFolder, action: "open" } }), "", Boolean(space)));
      });
  }
}
