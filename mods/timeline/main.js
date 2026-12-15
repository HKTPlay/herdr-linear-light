// Lightweight prompt timeline for plain terminals (local + remote machines).
// Zero LLM calls: scans `hc read <terminal> --lines 10000` for user prompt rows
// and jumps directly via `terminal.scroll`.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, panes, focused, hc, run, theme, window, layout } from "herdr";

function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

function isTimelineVisible() {
  const root = layout();
  const panel = findNode(root, "panel");
  if (!panel || panel.hidden) return false;
  const body = findNode(root, "panel-body");
  return !body || body.active === "timeline";
}

function activeTerminal() {
  const f = focused();
  if (f?.terminal) return f.terminal;
  const sp = spaces().find((s) => s.active);
  const tab = sp?.tabs?.find((t) => t.active);
  if (!tab) return null;
  const ps = panes().filter((p) => p.tab === tab.id && p.terminal);
  return (ps.find((p) => p.focused) ?? ps[0])?.terminal ?? null;
}

function parsePrompts(raw) {
  const lines = String(raw || "").split("\n");
  const total = lines.length;
  // Find the last input box separator (a line of horizontal rule chars near the bottom)
  // so we never include the live composer prompt itself.
  let cutoff = total;
  for (let i = total - 1; i >= Math.max(0, total - 20); i--) {
    const s = lines[i].trim();
    if (s.length >= 20 && /^[─━\-=]+$/.test(s)) {
      cutoff = i;
    }
  }
  const out = [];
  for (let i = 0; i < cutoff; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    let text = null;
    if (trimmed.startsWith("❯")) {
      const rest = trimmed.slice(1).trim();
      if (rest && !rest.startsWith('Try "') && !rest.startsWith("Auto mode:")) text = rest;
    } else if (/^>\s+\S/.test(rawLine)) {
      const rest = rawLine.replace(/^>\s+/, "").trim();
      if (rest && !rest.startsWith("Auto mode:") && !rest.startsWith('Try "')) text = rest;
    }
    if (!text) continue;
    // Skip duplicate back-to-back identical lines caused by redraws
    const prev = out[out.length - 1];
    if (prev && prev.text === text && i - prev.line <= 2) continue;
    out.push({ index: out.length + 1, line: i, text });
  }
  return { total, items: out };
}

export default class Timeline extends View {
  init(_props, cx) {
    this.term = null;
    this.items = [];
    this.total = 0;
    this.loading = false;
    this.activeIdx = null;
    this.lastSig = "";
    this.wasVisible = isTimelineVisible();
    if (this.wasVisible) this.refresh(cx, true);
    cx.timer.every(3000, (cx) => {
      if (window()?.active === false || !isTimelineVisible()) return;
      this.refresh(cx, false);
    });
  }

  refresh(cx, force) {
    const term = activeTerminal();
    if (!term) {
      if (this.term !== null || this.items.length) {
        this.term = null;
        this.items = [];
        this.total = 0;
        this.activeIdx = null;
        cx.notify();
      }
      return;
    }
    const switched = term !== this.term;
    if (switched) {
      this.term = term;
      this.items = [];
      this.activeIdx = null;
      this.lastSig = "";
    }
    if (this.loading && !force) return;
    this.loading = true;
    if (switched || force) cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await hc(["read", term, "--lines", "10000"]);
        if (this.term !== term) return;
        if (r?.code === 0) {
          const parsed = parsePrompts(r.stdout);
          const sig = `${term}:${parsed.total}:${parsed.items.length}:${parsed.items[parsed.items.length - 1]?.text ?? ""}`;
          if (sig !== this.lastSig || force) {
            this.lastSig = sig;
            this.total = parsed.total;
            this.items = parsed.items;
          }
        }
      } catch {}
      if (this.term === term) {
        this.loading = false;
        cx.notify();
      }
    });
  }

  jumpTo(item, cx) {
    const term = this.term;
    if (!term) return;
    this.activeIdx = item.index;
    const p = panes().find((x) => x.terminal === term);
    const rows = p?.scroll?.len ?? 34;
    const linesFromBottom = this.total - item.line;
    // Anchor from bottom because `hc read --lines 10000` slices from the tail of scrollback.
    if (linesFromBottom <= rows) {
      run("terminal.scroll", { to: "bottom", terminal: term });
    } else if (item.line <= 2 && p?.scroll?.total && p.scroll.total <= this.total) {
      run("terminal.scroll", { to: "top", terminal: term });
    } else {
      const upLines = Math.max(0, this.total - (Math.max(0, item.line - 2) + rows));
      run("terminal.scroll", { to: "bottom", terminal: term });
      if (upLines > 0) {
        cx.spawn(async () => {
          await cx.sleep(16);
          run("terminal.scroll", { lines: -upLines, terminal: term });
        });
      }
    }
    run("pane.focus", { terminal: term });
    cx.notify();
  }

  jumpBottom(cx) {
    if (!this.term) return;
    this.activeIdx = null;
    run("terminal.scroll", { to: "bottom", terminal: this.term });
    run("pane.focus", { terminal: this.term });
    cx.notify();
  }

  render(cx) {
    const t = theme();
    const visible = isTimelineVisible();
    const cur = activeTerminal();
    if (visible && (!this.wasVisible || (cur && cur !== this.term)) && !this.loading) {
      this.refresh(cx, true);
    }
    this.wasVisible = visible;

    const headerBtn = (id, label, action) =>
      div().id(id).h(22).px(7).rounded(5).flex().items_center().justify_center()
        .text_size(11).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click(action).child(label);

    return v_flex().size_full().min_h(0).bg(t.background).text_color(t.foreground)
      .child(
        h_flex().h(38).px(12).gap(6).items_center().flex_none().border_b(1).border_color(t.border)
          .child(svg("mods/timeline/timeline.svg").size(14).text_color(t.muted))
          .child(div().text_size(13).font_medium().child("时间线"))
          .child(div().text_size(11).text_color(t.dim).child(this.items.length ? `${this.items.length} 轮` : ""))
          .child(div().flex_1())
          .child(headerBtn("tl-bottom", "回底部", (_e, cx) => this.jumpBottom(cx)))
          .child(headerBtn("tl-refresh", "刷新", (_e, cx) => this.refresh(cx, true)))
      )
      .child(
        v_flex().id("tl-list").flex_1().min_h(0).p(8).gap(4).overflow_y_scrollbar()
          .when(!this.term, (el) => el.child(div().p(10).text_size(12).text_color(t.dim).child("当前没有聚焦的终端")))
          .when(Boolean(this.term) && this.loading && !this.items.length, (el) => el.child(div().p(10).text_size(12).text_color(t.dim).child("正在读取历史提问…")))
          .when(Boolean(this.term) && !this.loading && !this.items.length, (el) => el.child(div().p(10).text_size(12).text_color(t.dim).child("当前缓冲区还没有历史提问")))
          .children(this.items.map((item) => {
            const on = this.activeIdx === item.index;
            return h_flex().id(`tl-item-${item.index}`).px(9).py(7).gap(8).items_start().rounded(7).flex_none()
              .tooltip(item.text)
              .when(on, (el) => el.bg(t.selected))
              .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
              .on_click((_e, cx) => this.jumpTo(item, cx))
              .child(div().w(18).pt(1).flex_none().text_size(11).font_medium().text_color(on ? t.accent : t.dim).child(String(item.index)))
              .child(div().flex_1().min_w(0).text_size(12.5).text_color(on ? t.foreground : t.muted).truncate().child(item.text));
          }))
      );
  }
}
