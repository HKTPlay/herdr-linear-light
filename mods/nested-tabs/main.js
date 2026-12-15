// Workspace spaces: stable colored avatars, worktrees under their checkout,
// grouped by machine when more than one is known. After a space's name, the repo
// its first terminal is in now, only where unusual: branch, ahead/behind. Click to
// switch, right-click for its menu, drag to reorder.
// Each space lists its tabs under it, before its worktrees; the triangle folds them.
// A Claude Code agent's model, effort, context and sub-agents come from its own
// session files (claude-info.py, subagents.sh: from Over9k, MIT, LICENSE-over9k);
// a Codex agent's from the session file its process holds open (codex-info.py).

import { sampler } from "./machine-usage.js";
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, machines, panes, agents, run, openOverlay, pickFolder, notify, exec, hc, theme, shared, setShared, watchFolder, window, layout, readTextFile, appHome } from "herdr";

async function chooseProjectFolder(machine) {
  if (machine) {
    openOverlay({ mod: "project-folder-picker", kind: "dialog", width: 520, height: 450, props: { machine } });
    return;
  }
  try {
    const folder = await pickFolder({ prompt: "选择项目文件夹" });
    if (!folder) return;
    if (folder.split("/").some(part => part.startsWith("."))) {
      notify({ title: "请选择非隐藏文件夹" });
      return;
    }
    run("space.new", { machine: "", folder });
  } catch (error) {
    notify({ title: "无法打开文件夹", body: String(error), level: "warning" });
  }
}

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// Where a space is now: its first terminal's live folder, else where it was made.
// `ps`: panes(), read once by the caller (each read copies every pane).
function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}
const rowHeight = ({ tree }) => (tree ? 40 : 43);
// Left offsets inside a row, so a child's icon sits under its parent's avatar.
const CHEVRON = 18;
const LEAD_GAP = 5;
const TREE_INDENT = CHEVRON + LEAD_GAP;
const ROW_PAD = 8;
// The status column at each row's start: a margin, the column, a gap; LEFT is
// where a row's content starts (ROW_PAD before the column existed).
const GUTTER_PAD = 4;
const GUTTER = 10;
const GUTTER_GAP = 6;
const LEFT = GUTTER_PAD + GUTTER + GUTTER_GAP;
const IDLE_SHOWN = 8; // idle sub-agents listed under an open chip
// A Detailed agent row: name on the first line, details on a second, top-aligned.
const TALL = 52;
const TALL_PAD = 5;
// A tab with no terminal and no program icon (a file opened from Files or Changes).
const FILE = { icon: "mods/files/file.svg", tint: true };
const where = (s, ps) => JSON.stringify([s.machine ?? null, place(s, ps)]);
const base = (path) => path.replace(/\/+$/, "").split("/").pop();
// Changes made outside Herdr (an editor's save, a commit in another app): looked
// for this often, in repos the list shows, while the window is in front.
const FALLBACK = 60000;

// What a stored color name looks like on an avatar (the same in every mod
// that draws space avatars): one strong color per hue, light and dark alike.
const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };

const isClaude = (a) => a.app === "claude-code" || a.program?.key === "claude";
const isCodex = (a) => a.app === "codex" || a.program?.key === "codex";
// Claude Code puts a status glyph before the conversation's name in its title.
const agentTitle = (a) => (a.title ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();
let PY;
const python = (args) => (PY ??= exec("python3", ["-c", "1"]).then((r) => (r?.code === 0 ? "python3" : "python"), () => "python"))
  .then((py) => exec(py, args));

// An effort shortened to its words' capitals (high → H, xhigh → XH); "max" and
// Codex's "minimal" become MAX and MIN so they don't read as medium's M.
function effortShort(e) {
  if (!e) return null;
  if (e === "max") return "MAX";
  if (e === "minimal") return "MIN";
  return e.split(/[\s_-]+/).flatMap((w) => (/^x[a-z]{3,}$/.test(w) ? ["x", w.slice(1)] : [w]))
    .filter(Boolean).map((w) => w[0].toUpperCase()).join("");
}

// Whether an agent's details have anything to show (not so before its first reply).
const hasDetails = (i) => !!i && (i.model || i.effort || i.context != null || i.lastAt);

// How long since the agent last replied: "4m", "3h", "2d".
function ago(i) {
  if (!i?.lastAt) return null;
  const m = Math.max(0, Math.round((Date.now() / 1000 - i.lastAt) / 60));
  return m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
}

// gpui-kit can't measure text, so whether details fit is judged by characters.
const DETAIL_CH = 6.2;
const NAME_CH = 7.2;
const NAME_MIN = 9;

// A space speaks up only when something in it needs you.
export function glyph(status) {
  return status === "blocked" || status === "done" ? "●" : "·";
}

export function tone(t, status) {
  return t[status] ?? t.unknown;
}

export default class Spaces extends View {
  init(_props, cx) {
    this.git = {}; // where() -> { name, branch, ahead, behind, repo, linked }, null: not a repo
    this.checked = {}; // where() -> when it was last looked at
    this.unsure = new Set(); // where()s git couldn't answer for (a machine away)
    this.pending = new Set(); // where()s to look at next
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // space -> its where() at the last look
    this.watching = new Set(); // local repos' git folders
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    this.drag = null;
    this.hovered = null; // row under the pointer ("space-<id>" / "tab-<id>"): shows its + or ×
    this.tabsFolded = new Set(JSON.parse(localStorage.getItem("tabs.folded") ?? "[]"));
    this.tabsOpened = new Set(JSON.parse(localStorage.getItem("tabs.opened") ?? "[]")); // tabs showing their terminals
    this.subTabsFolded = new Set(JSON.parse(localStorage.getItem("subtabs.folded") ?? "[]")); // parent tabs whose child tabs are folded
    this.usage = new Map();
    this.machines = [];
    this.reconnecting = JSON.parse(localStorage.getItem("machines.reconnecting") ?? "{}");
    for (const state of Object.values(this.reconnecting)) state.busy = false;
    this.folded = new Set(JSON.parse(localStorage.getItem("machines.folded") ?? "[]"));
    this.refreshMachines(cx);
    cx.timer.every(15000, cx => this.refreshMachines(cx));
    this.info = {}; // agent address -> { model, effort, context, lastAt, transcript }
    this.subs = {}; // agent address -> its running and idle sub-agents (done ones dropped)
    this.subsDone = {}; // agent address -> how many of its sub-agents are done
    this.subsOpen = new Set(JSON.parse(localStorage.getItem("agents.subsOpen") ?? "[]"));
    this.detailed = false;
    this.loadInfo(cx);
    cx.timer.every(5000, (cx) => this.loadInfo(cx));
    cx.timer.every(60000, (cx) => cx.notify()); // the "4m"s move on
    // `git status` walks the whole tree, on another machine a process there:
    // only when its answer could have changed (see `due`).
    cx.timer.every(250, (cx) => this.checkNew(cx));
  }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const due = this.due(now, sp, panes());
    if (due.size) this.refreshGit(due, cx);
    if (sp.some((s) => !this.shown.has(s.id)) || this.orderingDue(now)) cx.notify();
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps) {
    // Moved there: what it knew of that place may be old.
    const at = {};
    for (const s of sp) at[s.id] = where(s, ps);
    const keys = new Set(Object.values(at).filter((k) => JSON.parse(k)[1]));
    const due = new Set([...keys].filter((k) => !(k in this.git)));
    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    this.at = at;
    const spaceOf = {};
    for (const s of sp) for (const t of s.tabs ?? []) spaceOf[t.id] = s;
    const busy = {};
    for (const p of ps) {
      if (!p.terminal || !spaceOf[p.tab]) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[spaceOf[p.tab].id], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    for (const m of machines()) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) for (const k of keys) if (JSON.parse(k)[0] === m.name) due.add(k);
      this.ready[m.name] = ready;
    }
    if (window().active) {
      for (const k of keys) {
        const asks = this.git[k] || this.unsure.has(k);
        if (asks && !this.folded.has(JSON.parse(k)[0]) && now - (this.checked[k] ?? 0) > FALLBACK) due.add(k);
      }
    }
    return due;
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    cx.spawn(async cx => {
      try { const r = await hc(["machine", "ls", "--json"]); if (r.code === 0) this.machines = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary); } catch {}
      const online = [null, ...this.machines.filter(m => m.state === "connected").map(m => m.name)];
      await Promise.all(online.map(async on => {
        try {
          const result = await exec(on ? "python3" : "/usr/bin/python3", ["-c", sampler], { on, timeout: 5000 });
          if (result.code !== 0) throw new Error("sample unavailable");
          const values = JSON.parse(result.stdout);
          if (values.length !== 2 || !values.every(v => Number.isInteger(v) && v >= 0 && v <= 100)) throw new Error("invalid sample");
          this.usage.set(on, values);
        } catch {
          this.usage.delete(on);
        }
      }));
      cx.notify();
    });
  }

  rebuilt(machine) {
    return machine?.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? "");
  }

  reconnect(machine, cx) {
    const name = machine.name;
    if (this.reconnecting[name]?.busy) return;
    const state = this.reconnecting[name] ??= { machine, removed: false };
    state.busy = true;
    state.error = null;
    localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
    cx.notify();
    cx.spawn(async cx => {
      try {
        const ask = async args => {
          const r = await hc([...args, "--json"]);
          if (r.code !== 0) {
            let error;
            try { error = JSON.parse(r.stdout || r.stderr).error?.message; } catch {}
            throw new Error(error || r.stderr || r.stdout || "无法连接。");
          }
        };
        if (!state.removed) {
          await ask(["machine", "rm", name]);
          state.removed = true;
          localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
        }
        const args = ["machine", "add"];
        if (machine.via) args.push("--via", machine.target);
        else args.push(machine.target);
        args.push("--name", name);
        if (machine.session) args.push("--session", machine.session);
        if (machine.temporary) args.push("--temp");
        await ask(args);
        this.folded.delete(name);
        localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
        delete this.reconnecting[name];
      } catch (e) {
        state.error = String(e.message ?? e);
        state.busy = false;
      }
      localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
      this.refreshMachines(cx);
      cx.notify();
    });
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        for (const key of keys) await this.check(key, cx);
      }
      const used = new Set(Object.values(this.git).filter(Boolean).map((g) => JSON.parse(g.repo)).filter(([on]) => !on).map(([, repo]) => repo));
      for (const repo of this.watching) if (!used.has(repo)) this.watching.delete(repo);
      this.refreshing = false;
      cx.notify();
    });
  }

  // One place's git: branch, ahead/behind, its repo.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      // No optional locks: a status that touched the index would wake the watch again.
      // Writes nothing under .git (index lock, fsmonitor cookie): watch() would wake on it.
      const r = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v2", "--branch"], { cwd, on });
      if (r.code !== 0) {
        // Only git's own "no" is remembered as no repo; anything else is asked again.
        if (!/not a git repository/i.test(r.stderr)) this.unsure.add(key);
        this.git[key] = null;
        return;
      }
      // The repo's own .git folder names it; a worktree's top differs from it.
      const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
      const common = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on });
      const repo = common.stdout.trim();
      const name = repo.endsWith("/.git") ? base(repo.slice(0, -5)) : base(repo).replace(/\.git$/, "");
      const info = { name, branch: null, ahead: 0, behind: 0, repo: JSON.stringify([on, repo]), linked: repo !== `${top.stdout.trim()}/.git` };
      for (const line of r.stdout.split("\n")) {
        if (line.startsWith("# branch.head ")) info.branch = line.slice(14);
        else if (line.startsWith("# branch.ab ")) {
          const [a, b] = line.slice(12).split(" ");
          info.ahead = Math.abs(parseInt(a, 10)) || 0;
          info.behind = Math.abs(parseInt(b, 10)) || 0;
        }
      }
      this.git[key] = info;
      if (!on) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    this.watching.add(repo);
    cx.spawn(async (cx) => {
      try {
        while (this.watching.has(repo)) {
          await watchFolder(repo);
          const mine = JSON.stringify([null, repo]);
          if (this.watching.has(repo)) this.refreshGit(Object.keys(this.git).filter((k) => this.git[k]?.repo === mine), cx);
        }
      } catch { this.watching.delete(repo); }
    });
  }

  menu(w) {
    // A popup is as tall as its items; height is only the most.
    openOverlay({ mod: "menu", kind: "popup", width: 200, height: 260, props: { tab: "space", target: { id: w.id } } });
  }

  orderingDue(now) {
    return this.ordering && now - this.ordering.at >= 1000
      && this.ordering.machines.every(name => machines().some(m => m.name === name && m.layout === "ready"));
  }

  // Spaces in order, each worktree space moved under its main checkout's.
  ordered() {
    const sp = spaces(), ps = panes();
    const ready = (w) => this.shown.has(w.id) || where(w, ps) in this.git || Date.now() - (this.born[w.id] ??= Date.now()) > 1500;
    for (const w of sp) if (!this.shown.has(w.id) && ready(w)) this.shown.add(w.id);
    const list = sp.map((w, i) => ({ w, i, g: this.git[where(w, ps)] ?? null }));
    const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
    const nested = (r) => r.g?.linked && mains.has(r.g.repo);
    const out = [];
    const placed = new Set(); // repos whose worktrees are listed (under the first of its spaces)
    for (const r of list) {
      if (nested(r)) continue;
      out.push({ ...r, tree: null });
      if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
      placed.add(r.g.repo);
      const kids = list.filter((k) => nested(k) && k.g.repo === r.g.repo);
      kids.forEach((k, n) => out.push({ ...k, tree: n === kids.length - 1 ? "└─" : "├─" }));
    }
    // Simulate the batch so later indexes include earlier moves. An attempted
    // write can lose a sync conflict: allow the echo to settle before retrying.
    const order = sp.map(w => w.id);
    const target = out.map(r => r.w.id);
    const key = JSON.stringify([order, target, machines()]);
    if (order.every((id, i) => id === target[i])) {
      this.ordering = null;
    } else if (this.ordering?.key !== key || this.orderingDue(Date.now())) {
      const moved = new Set();
      this.ordering = { key, at: Date.now(), machines: [] };
      for (let i = 0; i < out.length; i++) {
        const from = order.indexOf(out[i].w.id);
        if (from === i) continue;
        run("space.move", { id: out[i].w.id, index: i + 1 });
        moved.add(out[i].w.machine ?? null);
        order.splice(i, 0, order.splice(from, 1)[0]);
      }
      this.ordering.machines = [...moved];
    }
    return out.filter(r => this.shown.has(r.w.id));
  }

  // The rows, under a header per machine once one isn't this computer.
  grouped(t, collapsed) {
    const rows = this.ordered();
    const ps = panes();
    const byPane = new Map(agents().map((a) => [a.pane, a]));
    const draw = r => {
      this.resolvePendingParent(r.w);
      if (collapsed) return [this.compact(r, t)];
      const group = v_flex().id("group-" + r.w.id).flex_none().relative()
        .children([this.row(r, t, ps, byPane), ...this.tabRows(r, t, ps, byPane)]);
      return [this.dropZone(group, "space", r.w.machine, r.w, t)];
    };
    const remote = [...new Set([...rows.map(r => r.w.machine).filter(Boolean), ...this.machines.map(m => m.name), ...Object.keys(this.reconnecting)])].sort();
    const loading = m => {
      const layout = machines().find(k => k.name === m)?.layout;
      return layout === "loading" || (!layout && this.machines.some(k => k.name === m && k.state === "connected"))
        || spaces().some(s => (s.machine ?? null) === m && !this.shown.has(s.id));
    };
    const loadingRow = m => div().id(`machine-loading-${m ?? "local"}`).h(28).flex_none().px(8).text_size(12).text_color(t.dim).child(collapsed ? "…" : "加载中…");
    if (!remote.length) return loading(null) && !rows.length ? [loadingRow(null)] : rows.flatMap(draw);
    const machineNames = [null, ...remote];
    return machineNames.flatMap((m) => {
      const mine = rows.filter((r) => (r.w.machine ?? null) === m);
      const repair = this.reconnecting[m];
      const machine = this.machines.find(k => k.name === m) ?? repair?.machine;
      const connected = !m || machine?.state === "connected";
      const rebuilt = this.rebuilt(machine) || !!repair;
      const folded = this.folded.has(m);
      const head = h_flex().id(`machine-${m ?? "local"}`).h(44).flex_none().pl(collapsed ? 2 : 8).pr(collapsed ? 2 : 0).gap(5).items_center().text_size(15).font_medium().text_color(t.muted)
        .cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => {
          folded ? this.folded.delete(m) : this.folded.add(m);
          localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
          cx.notify();
        })
        .when(!collapsed, el => el.child(div().size(5).rounded(3).flex_none().bg(connected ? t.ansi2 : t.dim).opacity(0.55)))
        .child(svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(18).flex_none())
        .when(!collapsed, el => el.child(div().flex_1().min_w(0).truncate().child(m ?? (window()?.platform === "macos" ? "mac" : "local")))
          .when(!connected && !rebuilt, el => el.child(div().flex_none().child((machine?.state ?? "asleep").replace(/_/g, " "))))
          .when(rebuilt, el => el.child(h_flex().flex_none().gap(3).items_center()
            .child(div().max_w(140).truncate().child(repair?.error || "已重建 ·"))
            .child(div().id(`machine-connect-${m}`).text_color(repair?.error ? t.blocked : t.muted)
              .hover(s => s.text_color(t.foreground))
              .tooltip(repair?.error || "这台机器已重建或更换。点击连接新机器。")
              .on_click((_e, cx) => { cx.stop_propagation(); this.reconnect(machine, cx); })
              .child(repair?.busy ? "连接中…" : "连接"))))
          .when(connected, el => el.child(h_flex().flex_none().gap(7).text_size(11.5).text_color(t.dim)
            .children(["CPU", "内存"].map((label, i) => {
              const value = this.usage.get(m)?.[i];
              return h_flex().w(55).flex_none().items_center().justify_between()
                .child(div().child(label)).child(div().child(value == null ? "—" : `${value}%`));
            }))))
          .when(connected, el => el.child(div().id(`machine-add-${m ?? "local"}`).size(32).ml(8).flex_none().flex().items_center().justify_center().rounded(7).hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); chooseProjectFolder(m); }).child(svg("mods/workspace-chrome/plus.svg").size(18)))));
      if (folded || (!collapsed && rebuilt)) return [head];
      if (mine.length) return [head, ...mine.flatMap(draw)];
      return loading(m) ? [head, loadingRow(m)] : [head];
    });
  }

  // Only what's unusual, after the name: "herdr \u00b7 spike \u21912 \u21931". The repo or
  // branch goes when the name already says it (a worktree is named after its branch),
  // and master/main go: nearly every space is on one.
  gitTail(g, tree, name, t) {
    const raw = g.branch ?? "detached";
    const same = (a) => a.toLowerCase() === name.toLowerCase();
    const branch = same(raw) || raw === "master" || raw === "main" ? "" : raw;
    const repo = tree || same(g.name) ? "" : g.name;
    const where = [repo, branch].filter(Boolean).join(" \u00b7 ");
    return h_flex()
      .flex_1()
      .min_w(0)
      .gap(5)
      .justify_end()
      .items_center()
      .text_size(11.5)
      .text_color(t.dim)
      .when(Boolean(where), (el) => el.child(div().min_w(0).truncate().child(where)))
      .when(g.ahead > 0, (el) => el.child(div().flex_none().text_color(t.ansi2).child(`\u2191${g.ahead}`)))
      .when(g.behind > 0, (el) => el.child(div().flex_none().text_color(t.ansi1).child(`\u2193${g.behind}`)));
  }

  // Each local Claude Code and Codex agent's details, and Claude's sub-agents, from their
  // own files. One look at a time; a stuck one is given up after a minute.
  loadInfo(cx) {
    if (this.infoBusy && Date.now() - this.infoBusy < 60000) return;
    this.infoBusy = Date.now();
    cx.spawn(async (cx) => {
      const info = {}, subs = {}, subsDone = {};
      try {
        const claude = agents().filter((a) => !a.address.includes("/") && isClaude(a));
        if (claude.length) {
          const dir = `${appHome()}/mods/nested-tabs`;
          this.ciScript ??= await readTextFile(`${dir}/claude-info.py`).catch(() => null);
          this.subScript ??= await readTextFile(`${dir}/subagents.sh`).catch(() => null);
          const r = this.ciScript ? await python(["-c", this.ciScript]).catch(() => null) : null;
          let all = {};
          try { all = JSON.parse(r?.stdout || "{}"); } catch {}
          for (const a of claude) {
            const i = all[a.address];
            if (!i) continue;
            info[a.address] = i;
            if (!this.subScript || !i.transcript) continue;
            const s = await exec("sh", ["-c", this.subScript, "sh", i.transcript]).catch(() => null);
            // Running ones first, then idle teammates; newest first in each.
            // A line without its 11 fields would put each value in the wrong place.
            const list = (s?.stdout ?? "").split("\n").map((l) => l.split("\t")).filter((f) => f.length === 11).map((f) => {
              const [id, at, desc, type, model, , , effort, , done, idle] = f;
              return { id, at: +at, desc, type, model, effort: effort || null, done: done === "1", idle: idle === "1" };
            });
            const alive = list.filter((x) => !x.done).sort((x, y) => x.idle - y.idle || y.at - x.at);
            const done = list.length - alive.length;
            if (alive.length || done) subs[a.address] = alive;
            if (done) subsDone[a.address] = done;
          }
        }
        // Codex agents: their session file is found through the terminal's process.
        const codex = agents().filter((a) => !a.address.includes("/") && isCodex(a));
        if (codex.length) {
          this.cxScript ??= await readTextFile(`${appHome()}/mods/nested-tabs/codex-info.py`).catch(() => null);
          const args = [];
          for (const a of codex) {
            const g = await hc(["get", a.address, "--json"]).catch(() => null);
            let pid = null;
            try { pid = JSON.parse(g?.stdout || "{}").pid; } catch {}
            if (pid) args.push(`${a.address}:${pid}`);
          }
          const r = this.cxScript && args.length ? await python(["-c", this.cxScript, ...args]).catch(() => null) : null;
          let all = {};
          try { all = JSON.parse(r?.stdout || "{}"); } catch {}
          for (const a of codex) if (all[a.address]) info[a.address] = all[a.address];
        }
      } finally {
        this.infoBusy = null;
      }
      const next = JSON.stringify([info, subs, subsDone]);
      if (next !== this.infoKey) {
        this.infoKey = next;
        this.info = info;
        this.subs = subs;
        this.subsDone = subsDone;
        cx.notify();
      }
    });
  }


  // What follows an agent's name. Out of room, it gives way in this order: effort
  // shortens to its capitals, the model goes, then the name truncates; the context
  // and the time since its last reply always stay. `room`: px for name and details.
  fit(a, i, room, nameLen) {
    const pct = i.context == null ? null : Math.round(i.context);
    const when = a.status === "working" ? null : ago(i);
    let model = i.model, effort = i.effort;
    const width = () => [model, effort, pct == null ? null : `${pct}%`, when].filter(Boolean).join(" · ").length * DETAIL_CH;
    const name = Math.min(nameLen, NAME_MIN) * NAME_CH;
    if (name + width() > room) effort = effortShort(i.effort);
    if (name + width() > room) model = null;
    return { model, effort, pct, when };
  }

  // "Opus 5.5 · H · 19% · 4m": context green, yellow from 50%, red from 80%.
  detailLine(d, t) {
    const parts = [
      d.model && div().child(d.model),
      d.effort && div().child(d.effort),
      d.pct != null && div().text_color(d.pct >= 80 ? t.ansi1 : d.pct >= 50 ? t.ansi3 : t.ansi2).child(`${d.pct}%`),
      d.when && div().child(d.when),
    ].filter(Boolean);
    const dotted = parts.flatMap((p, n) => (n ? [div().child("·"), p] : [p]));
    return h_flex().flex_none().gap(4).items_center().text_size(11).text_color(t.dim).children(dotted);
  }

  // An agent has a chip while it has sub-agents running, idle or done.
  hasSubs(addr) {
    return addr in this.subs;
  }

  // The chip's running count: "–" for none, so a chip with only idle or done
  // sub-agents still shows.
  running(all) {
    const n = all.filter((s) => !s.idle).length;
    return n ? String(n) : "\u2013";
  }

  // The px its chip takes at a row's end, gap included (judged by characters).
  chipWidth(addr) {
    const all = this.subs[addr] ?? [];
    const idle = all.filter((s) => s.idle).length;
    const text = this.running(all) + (idle ? ` · ${idle}` : "");
    return 30 + text.length * DETAIL_CH;
  }

  // How many sub-agents an agent has running, then idle ("3 · 11"); a click
  // shows or hides them, and how many are done.
  subsChip(addr, t) {
    const open = this.subsOpen.has(addr);
    const all = this.subs[addr];
    const idle = all.filter((s) => s.idle).length;
    return h_flex().id(`subs-${addr}`).h(16).px(4).gap(3).flex_none().items_center().rounded(4)
      .bg(t.raised).text_size(10.5).text_color(t.foreground).hover((s) => s.bg(t.hover))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (open) this.subsOpen.delete(addr);
        else this.subsOpen.add(addr);
        localStorage.setItem("agents.subsOpen", JSON.stringify([...this.subsOpen]));
        cx.notify();
      })
      .child(this.running(all))
      .when(idle > 0, (el) => el.child(div().text_color(t.dim).child(`· ${idle}`)))
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(8));
  }

  // An agent's name and details: on one line (compact), or the details under the
  // name (detailed). `room` is what the row leaves for both.
  nameAndDetails(name, a, room, t) {
    const i = a && this.info[a.address];
    if (!hasDetails(i)) return div().flex_1().min_w(0).truncate().child(name);
    // Detailed has a line of its own for the details: all of them, unshortened.
    if (this.detailed) {
      const full = { model: i.model, effort: i.effort, pct: i.context == null ? null : Math.round(i.context), when: a.status === "working" ? null : ago(i) };
      return v_flex().flex_1().min_w(0)
        .child(div().truncate().line_height("18px").child(name))
        .child(div().mt(3).min_w(0).overflow_hidden().child(this.detailLine(full, t).line_height("14px")));
    }
    return h_flex().flex_1().min_w(0).gap(6).items_center()
      .child(div().min_w(0).truncate().child(name))
      .child(this.detailLine(this.fit(a, i, room, [...name].length), t));
  }

  // The px a row leaves for its name and details: the list's width less its
  // indent, icon, gaps and what sits at its end.
  room(indent, ends) {
    const sidebar = find(layout(), "sidebar")?.size?.px ?? 268;
    return sidebar - 16 - (LEFT - ROW_PAD) - indent - ROW_PAD - CHEVRON - 7 * 3 - ends;
  }

  statusCell(status, t) {
    const mark = this.status(status, t);
    return h_flex().w(GUTTER).h(CHEVRON).flex_none().items_center().justify_center()
      .when(Boolean(mark), el => el.child(div().opacity(0.85).child(mark)));
  }

  // What sits at a row's end (chip, ×), on its first line: a two-line row
  // aligns its items to the top.
  end(el) {
    return h_flex().h(CHEVRON).flex_none().items_center().child(el);
  }

  // The fold arrow's column, then the program icon: a child row has the same
  // two columns, so its icon sits under its parent's. Two programs or more
  // (a folded tab with several agents): their icons overlap.
  lead(first, progs, t, active = false) {
    const icon = (prog, size) => (prog.tint
      ? svg(prog.icon).size(size).text_color(active ? t.foreground : t.muted)
      : div().size(6).rounded(3).bg(active ? t.accent : "#c5cad4"));
    const shown = progs.filter((p) => p?.icon);
    return h_flex().flex_none().gap(2).items_center()
      .when(Boolean(first), (el) => el.child(first))
      .child(h_flex().relative().size(14).flex_none().items_center().justify_center()
        .when(shown.length >= 1, (el) => el.child(icon(shown[0], 13))));
  }

  // The most urgent of several statuses: blocked, then working, then done.
  rollup(statuses) {
    for (const s of ["blocked", "working", "done"]) if (statuses.includes(s)) return s;
    return null;
  }

  tabStatus(c, ps, byPane) {
    return this.rollup([c.status, ...ps.filter((p) => p.tab === c.id).map((p) => byPane.get(p.pane)?.status)]);
  }

  arrow(id, open, color, toggle, t) {
    return div().id(id).size(CHEVRON).flex_none().flex().items_center().justify_center().rounded(3)
      .text_color(color).hover((s) => s.text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); toggle(); cx.notify(); })
      // Lucide draws the arrow in the middle half of its box: 16 shows about 8 px.
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(16));
  }

  toggleTab(id) {
    if (this.tabsOpened.has(id)) this.tabsOpened.delete(id);
    else this.tabsOpened.add(id);
    const ids = new Set(spaces().flatMap((s) => (s.tabs ?? []).map((c) => c.id)));
    localStorage.setItem("tabs.opened", JSON.stringify([...this.tabsOpened].filter((x) => ids.has(x))));
  }

  // An agent's sub-agents, under it while its chip is open: running ones with a
  // spinner, idle teammates dimmed with a hollow circle (the newest few only),
  // then a line with how many are done.
  // A line runs down from under the agent's icon and turns right at the last
  // one, bracketing them. `indent`: the agent's icon column.
  subRows(addr, indent, t) {
    if (!this.subsOpen.has(addr)) return [];
    const all = this.subs[addr] ?? [];
    const running = all.filter((s) => !s.idle), idle = all.filter((s) => s.idle);
    const shown = [...running, ...idle.slice(0, IDLE_SHOWN)];
    const more = idle.length - IDLE_SHOWN;
    const done = this.subsDone[addr] ?? 0;
    const count = shown.length + (more > 0 ? 1 : 0) + (done ? 1 : 0);
    const H = 22, mid = CHEVRON / 2;
    const guide = (last) => div().relative().w(CHEVRON).h(H).flex_none()
      .child(div().absolute().left(mid).top(0).w(1).h(last ? H / 2 : H).bg(t.border))
      .when(last, (el) => el.child(div().absolute().left(mid).top(H / 2).w(mid).h(1).bg(t.border)));
    const row = (id, n) => h_flex().id(id).h(H).flex_none().pl(indent + LEFT - ROW_PAD).pr(ROW_PAD).gap(4).items_center().text_size(12)
      .child(guide(n === count - 1));
    const rows = shown.map((s, n) => row(`sub-${addr}-${s.id}`, n)
      .text_color(s.idle ? t.dim : t.muted)
      .child(h_flex().size(14).flex_none().items_center().justify_center()
        .when(!s.idle, (el) => el.child(svg("mods/workspace-chrome/spinner.svg").size(10).text_color(t.dim).spin(1800)))
        .when(s.idle, (el) => el.child(div().size(7).rounded(4).border(1).border_color(t.dim))))
      .child(div().flex_1().min_w(0).truncate().child(s.desc || s.type || "sub-agent"))
      .when(Boolean(s.type), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(s.type))));
    if (more > 0) {
      rows.push(row(`sub-${addr}-more`, shown.length).text_color(t.dim).child(div().w(14).flex_none())
        .child(div().child(`… ${more} more idle`)));
    }
    if (done) {
      rows.push(row(`sub-${addr}-done`, count - 1).text_color(t.dim)
        .child(h_flex().size(14).flex_none().items_center().justify_center().child("\u2713"))
        .child(div().child(`${done} done`)));
    }
    return rows;
  }

  // An opened tab with several terminals lists each under it: an agent with its
  // details, or a plain terminal. A click focuses that pane.
  paneRows(w, c, list, childMl, byPane, t) {
    const pills = list.map((p) => {
      const a = byPane.get(p.pane);
      const on = w.active && c.active && p.focused;
      const name = p.name || (a ? agentTitle(a) || a.program?.name || "智能体" : p.program?.name ?? (p.title || "终端"));
      const prog = (a ?? p).program;
      return h_flex().id(`pane-${p.pane}`).flex_1().min_w(0).h(26).px(7).gap(5).items_center().rounded(6)
        .text_size(12).text_color(on ? t.foreground : t.muted)
        .when(on, (el) => el.bg(t.selected))
        .when(!on, (el) => el.border(1).border_color(t.border).hover((s) => s.bg(t.hover).text_color(t.foreground)))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => {
          if (!w.active) run("space.select", { id: w.id });
          if (!c.active) run("tab.select", { id: c.id });
          run("pane.focus", { pane: p.pane });
          cx.notify();
        })
        .child(div().size(5).rounded(3).flex_none().bg(on ? t.accent : "#c5cad4"))
        .child(div().flex_1().min_w(0).truncate().child(name))
        .when(Boolean(a?.status && a.status !== "idle"), (el) => el.child(this.status(a.status, t)));
    });
    return [h_flex().id(`panes-row-${c.id}`).h(32).flex_none().ml(childMl).mr(ROW_PAD).gap(5).items_center().children(pills)];
  }

  tabsOpen(w) {
    return !this.tabsFolded.has(w.id);
  }

  toggleTabs(w) {
    if (this.tabsFolded.has(w.id)) this.tabsFolded.delete(w.id);
    else this.tabsFolded.add(w.id);
    const ids = new Set(spaces().map((s) => s.id));
    localStorage.setItem("tabs.folded", JSON.stringify([...this.tabsFolded].filter((id) => ids.has(id))));
  }

  openTabs(w) {
    if (!this.tabsFolded.has(w.id)) return;
    this.tabsFolded.delete(w.id);
    const ids = new Set(spaces().map((s) => s.id));
    localStorage.setItem("tabs.folded", JSON.stringify([...this.tabsFolded].filter((id) => ids.has(id))));
  }

  chevron(w, t) {
    const open = this.tabsOpen(w);
    // One tab or none: little to fold, so the arrow steps back.
    const few = (w.tabs?.length ?? 0) <= 1;
    return this.arrow(`fold-${w.id}`, open, few ? t.dim : t.muted, () => this.toggleTabs(w), t);
  }

  // New tab, on the active or hovered space's row: drawn like a tab row's ×, at
  // the same right edge. Passes target space/folder/machine directly so opening
  // the menu does not prematurely switch the active terminal.
  addTab(w, t) {
    return div().id(`add-${w.id}`).flex_none().text_color(t.dim).hover((s) => s.text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        openOverlay({ mod: "custom-new-menu", kind: "popup", width: 250, height: 512, props: { space: w.id, folder: w.folder, machine: w.machine ?? "" } });
      })
      .child(svg("mods/workspace-chrome/plus.svg").size(12));
  }

  // Remember which row the pointer is on, so it can show its + or ×.
  hover(key) {
    return (on, cx) => {
      if (on) this.hovered = key;
      else if (this.hovered === key) this.hovered = null;
      cx.notify();
    };
  }

  // Working: spinner. Blocked or done: a dot in its color. Idle: nothing.
  status(status, t) {
    if (status === "working") return svg("mods/workspace-chrome/spinner.svg").size(10).flex_none().text_color(t.working).spin(900);
    if (status === "blocked" || status === "done") return div().size(5).rounded(3).flex_none().bg(t[status]);
    return null;
  }

  // A space's tabs: status, program icon, name, close on the shown one. A tab
  // with one terminal carries its agent's details on its own row. One with
  // several folds: folded (the default), it keeps its own name and carries the
  // details of its agent if it has just one, without sub-agents; opened, it lists
  // its terminals under it (paneRows).
  beginDrag(kind, owner, id, event, cx) {
    cx.stop_propagation();
    this.drag = { kind, owner, id, origin: event.position, moving: false, target: null };
  }

  dropZone(el, kind, owner, item, t) {
    const matches = () => this.drag?.kind === kind && this.drag.owner === owner;
    const drag = this.drag;
    const after = e => e.local_position.y >= e.bounds.height / 2;
    return el
      .when(matches() && drag.moving, row => row.cursor_grabbing())
      .when(matches() && drag.moving && drag.id === item.id, row => row.opacity(0.7))
      .when(matches() && drag.target === item.id && drag.id !== item.id, row => row.child(
        div().absolute().left(kind === "tab" ? ROW_PAD + TREE_INDENT : 4).right(4).h(3).rounded(1).bg(t.accent)
          .when(drag.after, line => line.bottom(0)).when(!drag.after, line => line.top(0))))
      .on_mouse_move((e, cx) => {
        if (!matches() || e.pressed_button !== "left") return;
        const d = this.drag;
        if (!d.moving && Math.hypot(e.position.x - d.origin.x, e.position.y - d.origin.y) < 4) return;
        const side = after(e);
        if (d.moving && d.target === item.id && d.after === side) return;
        Object.assign(d, { moving: true, target: item.id, after: side });
        cx.notify();
      })
      .on_hover((inside, cx) => {
        if (!inside && matches() && this.drag.target === item.id) {
          this.drag.target = null;
          cx.notify();
        }
      })
      .on_mouse_up("left", (e, cx) => {
        if (!matches()) return;
        const d = this.drag;
        this.drag = null;
        cx.stop_propagation();
        if (d.id === item.id && !d.moving) {
          if (kind === "tab") {
            run("space.select", { id: owner });
            run("tab.select", { id: item.id });
          } else if (item.tabs?.length) {
            this.toggleTabs(item);
          } else {
            run("space.select", { id: item.id });
          }
        } else if (d.id !== item.id && e.local_position && e.bounds
          && (d.moving || Math.hypot(e.position.x - d.origin.x, e.position.y - d.origin.y) >= 4)) {
          if (kind === "tab") {
            const parents = { ...(shared("tab.parents") ?? {}) };
            const targetParent = parents[item.id] ?? null;
            let cyclic = false;
            for (let cur = targetParent; cur; cur = parents[cur]) {
              if (cur === d.id) { cyclic = true; break; }
            }
            if (!cyclic && (parents[d.id] ?? null) !== targetParent) {
              if (targetParent) parents[d.id] = targetParent;
              else delete parents[d.id];
              setShared("tab.parents", parents);
            }
          }
          const list = kind === "space" ? spaces() : spaces().find(w => w.id === owner)?.tabs ?? [];
          const from = list.findIndex(x => x.id === d.id), to = list.findIndex(x => x.id === item.id);
          const index = to + Number(after(e)) - Number(from < to);
          if (from >= 0 && to >= 0 && from !== index) run(kind + ".move", { id: d.id, index: index + 1 });
        }
        cx.notify();
      });
  }

  toggleSubTabs(id) {
    if (this.subTabsFolded.has(id)) this.subTabsFolded.delete(id);
    else this.subTabsFolded.add(id);
    localStorage.setItem("subtabs.folded", JSON.stringify([...this.subTabsFolded]));
  }

  resolvePendingParent(w) {
    const exp = shared("space.autoExpand");
    if (exp) {
      if (Date.now() - (exp.at ?? 0) > 15000) {
        setShared("space.autoExpand", null);
      } else if (exp.space === w.id) {
        this.openTabs(w);
        setShared("space.autoExpand", null);
      }
    }
    const pending = shared("tab.pendingParent");
    if (!pending || pending.space !== w.id) return;
    if (Date.now() - (pending.at ?? 0) > 15000) {
      setShared("tab.pendingParent", null);
      return;
    }
    const known = new Set(pending.known ?? []);
    const fresh = (w.tabs ?? []).find((t) => !known.has(t.id));
    if (!fresh) return;
    const parents = { ...(shared("tab.parents") ?? {}) };
    if (pending.parent && pending.parent !== fresh.id) {
      parents[fresh.id] = pending.parent;
      setShared("tab.parents", parents);
      this.openTabs(w);
      if (this.subTabsFolded.has(pending.parent)) this.toggleSubTabs(pending.parent);
    }
    setShared("tab.pendingParent", null);
  }

  tabRows({ w, tree }, t, ps, byPane) {
    if (!this.tabsOpen(w)) return [];
    const baseIndent = ROW_PAD + 24 + (tree ? 16 : 0);
    const tabs = w.tabs ?? [];
    const validIds = new Set(tabs.map((x) => x.id));
    const parents = shared("tab.parents") ?? {};
    const childrenOf = new Map();
    const roots = [];
    for (const c of tabs) {
      const pid = parents[c.id];
      if (pid && pid !== c.id && validIds.has(pid)) {
        if (!childrenOf.has(pid)) childrenOf.set(pid, []);
        childrenOf.get(pid).push(c);
      } else {
        roots.push(c);
      }
    }

    const collectDescendants = (id, visited = new Set()) => {
      const out = [];
      for (const k of childrenOf.get(id) ?? []) {
        if (visited.has(k.id)) continue;
        visited.add(k.id);
        out.push(k, ...collectDescendants(k.id, visited));
      }
      return out;
    };

    const drawTab = (c, depth, seen) => {
      if (seen.has(c.id)) return null;
      seen.add(c.id);
      const rowMl = LEFT + 14 + (tree ? 16 : 0) + depth * 20;
      const childMl = rowMl + 20;
      const program = ps.find((p) => p.tab === c.id && p.program?.agent)?.program ?? ps.find((p) => p.tab === c.id)?.program;
      const name = /^tb\d+$/.test(c.name) ? program?.name ?? "终端" : c.name;

      const list = ps.filter((p) => p.tab === c.id && p.terminal);
      const several = list.length > 1;
      const kids = childrenOf.get(c.id) ?? [];
      const hasKids = kids.length > 0;
      const kidsOpen = hasKids && !this.subTabsFolded.has(c.id);
      const descendants = hasKids && !kidsOpen ? collectDescendants(c.id) : [];
      const on = w.active && (c.active || descendants.some((d) => d.active));
      const opened = several && this.tabsOpened.has(c.id);
      const inside = list.map((p) => byPane.get(p.pane)).filter(Boolean);
      const a = (several ? (!opened && inside.length === 1 ? inside[0] : null) : list.length === 1 ? byPane.get(list[0].pane) : null) ?? null;
      const chip = !several && a && this.hasSubs(a.address) ? this.subsChip(a.address, t) : null;
      const many = several && !opened && inside.length > 1;
      const foldBtn = hasKids
        ? div().id(`fold-${c.id}`).absolute().left(rowMl - 15).top(depth > 0 ? 10 : 12).size(14).flex().items_center().justify_center().rounded(4)
            .text_color(t.dim).hover((s) => s.text_color(t.foreground))
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click((_e, cx) => { cx.stop_propagation(); this.toggleSubTabs(c.id); cx.notify(); })
            .child(svg(`mods/files/chevron-${kidsOpen ? "down" : "right"}.svg`).size(10))
        : null;
      const foldedChildStatus = descendants.length ? this.rollup(descendants.map((d) => this.tabStatus(d, ps, byPane))) : null;
      const status = several ? foldedChildStatus : this.rollup([this.tabStatus(c, ps, byPane), foldedChildStatus].filter(Boolean));
      const closing = on || this.hovered === `tab-${c.id}`;
      const room = this.room(rowMl, (chip ? this.chipWidth(a.address) : 0) + (34 + GUTTER + 7));
      const tall = !several && this.detailed && a && hasDetails(this.info[a.address]);
      const label = c.zoomed ? `${name} Z` : name;
      const guideX = rowMl + 13;
      const actions = h_flex().gap(4).items_center().flex_none()
        .child(div().id(`subnew-${c.id}`).size(18).flex().items_center().justify_center().rounded(4)
          .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip("新建子对话")
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => {
            cx.stop_propagation();
            openOverlay({ mod: "custom-new-menu", kind: "popup", width: 240, props: { space: w.id, parent: c.id, parentName: name } });
          })
          .child(svg("mods/workspace-chrome/plus.svg").size(13)))
        .child(div().id(`close-${c.id}`).size(18).flex().items_center().justify_center().rounded(4)
          .text_color(t.dim).hover((s) => s.text_color(t.foreground))
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); })
          .child(svg("mods/pane/close.svg").size(12)));

      const row = several
        ? h_flex().relative().id(`tab-${c.id}`).h(depth > 0 ? 34 : 38).flex_none().ml(rowMl).pl(6).pr(ROW_PAD).gap(5).items_center().rounded(7)
            .when(on && !c.active, (el) => el.bg(t.selected))
            .on_mouse_down("left", (e, cx) => this.beginDrag("tab", w.id, c.id, e, cx))
            .on_hover(this.hover(`tab-${c.id}`))
            .on_mouse_down("right", (_e, cx) => {
              cx.stop_propagation();
              openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: w.id } } });
            })
            .on_mouse_down("middle", (_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); })
            .child(h_flex().flex_1().min_w(0).gap(4).items_center().children(list.map((p) => {
              const pa = byPane.get(p.pane);
              const pon = w.active && c.active && p.focused;
              const pname = p.name || (pa ? agentTitle(pa) || pa.program?.name || "智能体" : p.program?.name ?? (p.title || "终端"));
              return h_flex().id(`pane-${p.pane}`).flex_1().min_w(0).h(26).px(6).gap(4).items_center().rounded(6)
                .tooltip(pname)
                .text_size(12).text_color(pon ? t.foreground : t.muted)
                .when(pon, (el) => el.bg(t.selected))
                .when(!pon, (el) => el.border(1).border_color(t.border).hover((s) => s.bg(t.hover).text_color(t.foreground)))
                .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                .on_click((_e, cx) => {
                  if (!w.active) run("space.select", { id: w.id });
                  if (!c.active) run("tab.select", { id: c.id });
                  run("pane.focus", { pane: p.pane });
                  cx.notify();
                })
                .child(div().size(5).rounded(3).flex_none().bg(pon ? t.accent : "#c5cad4"))
                .child(div().flex_1().min_w(0).truncate().child(pname))
                .when(Boolean(pa?.status && pa.status !== "idle"), (el) => el.child(this.status(pa.status, t)));
            })))
            .when(Boolean(status), (el) => el.child(this.statusCell(status, t)))
            .when(closing, (el) => el.child(this.end(actions)))
        : h_flex().relative().id(`tab-${c.id}`).h(tall ? TALL : depth > 0 ? 34 : 38).flex_none().ml(rowMl).pl(6).pr(ROW_PAD).gap(6).items_center().rounded(7)
            .when(tall, (el) => el.items_start().pt(TALL_PAD))
            .text_size(depth > 0 ? 13 : 14).text_color(on ? t.foreground : t.muted)
            .when(on, (el) => el.bg(t.selected))
            .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
            .on_mouse_down("left", (e, cx) => {
              this.beginDrag("tab", w.id, c.id, e, cx);
              if (e.click_count === 2) run("tab.rename", { id: c.id });
            })
            .on_hover(this.hover(`tab-${c.id}`))
            .on_mouse_down("right", (_e, cx) => {
              cx.stop_propagation();
              openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: w.id } } });
            })
            // A middle click closes it, like its ×.
            .on_mouse_down("middle", (_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); })
            .child(this.lead(null, [program?.icon || list.length ? program : FILE], t, on))
            .child(this.nameAndDetails(label, a, room, t))
            .when(Boolean(chip), (el) => el.child(this.end(chip)))
            .child(this.statusCell(status, t))
            .when(!closing, el => el.child(div().w(12).flex_none()))
            .when(closing, (el) => el.child(this.end(actions)));
      const rowWrap = foldBtn
        ? div().relative().flex_none().child(row).child(foldBtn)
        : row;
      const paneNodes = !several && chip ? this.subRows(a.address, childMl, t) : [];
      const subTabNodes = kidsOpen ? kids.map((k) => drawTab(k, depth + 1, seen)).filter(Boolean) : [];
      const nestedNodes = [...paneNodes, ...subTabNodes];
      const nestedWrap = nestedNodes.length
        ? [v_flex().relative().flex_none()
            .child(div().absolute().left(guideX).top(2).bottom(8).w(1).bg(t.border))
            .children(nestedNodes)]
        : [];
      const group = v_flex().id("tab-group-" + c.id).flex_none().relative().children([rowWrap, ...nestedWrap]);
      return this.dropZone(group, "tab", w.id, c, t);
    };

    const seen = new Set();
    return roots.map((c) => drawTab(c, 0, seen)).filter(Boolean);
  }

  row({ w, i, g, tree }, t, ps, byPane) {
    const open = this.tabsOpen(w);
    // With its tabs listed, the shown tab carries the highlight instead of the space.
    const on = w.active && !(open && w.tabs?.length);
    // An open space leaves its status to its tabs' rows.
    const status = open ? null : this.rollup([w.status, ...(w.tabs ?? []).map((c) => this.tabStatus(c, ps, byPane))]);
    const colors = shared("space.colors") ?? {};
    const color = colors[w.id] ?? "ansi6";
    const fill = color.startsWith("#") ? color : (MARK[color] ?? t[color]);
    return v_flex()
      .relative()
      .id(`space-${w.id}`)
      .pr(ROW_PAD)
      .h(rowHeight({ tree }))
      .flex_none()
      .justify_center()
      .rounded(8)
      .cursor_pointer()
      .when(on, (el) => el.bg(t.selected))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .on_mouse_down("left", (e, cx) => {
        this.beginDrag("space", w.machine, w.id, e, cx);
      })
      .on_hover(this.hover(`space-${w.id}`))
      .on_mouse_down("right", () => this.menu(w))
      .child(h_flex().w_full().min_w(0).items_center().pl(LEFT + 14).child(
        h_flex()
          .flex_1()
          .min_w(0)
          .gap(9)
          .items_center()
          .child(h_flex().id(`space-fold-${w.id}`).flex_none().gap(LEAD_GAP).items_center()
            .when(Boolean(tree), el => el.pl(16))
            .when(Boolean(tree), el => el.child(svg("mods/workspace-chrome/branch.svg").size(13).text_color(t.dim)))
            .when(!tree, el => el.child(w.machine
              ? image("mods/nested-tabs/remote-folder.png").size(16).flex_none()
              : svg("mods/workspace-chrome/folder.svg").size(17).flex_none().text_color(t.dim))))
          .child(div().flex_shrink(0).max_w(150).truncate().text_color(t.foreground).child(w.name))
          .child(g ? this.gitTail(g, tree, w.name, t) : div().flex_1())
          .child(this.statusCell(status, t))
          .child(w.active || this.hovered === `space-${w.id}` ? this.addTab(w, t) : div().w(12).flex_none()),
      ));
  }

  compact({ w, i }, t) {
    return h_flex()
      .id(`space-${w.id}`)
      .h(26)
      .flex_none()
      .justify_center()
      .gap(4)
      .when(w.active, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover))
      .on_click(() => run("space.select", { id: w.id }))
      .child(div().text_color(w.active ? t.foreground : t.muted).child(String(i + 1)))
      .child(div().text_color(tone(t, w.status)).child(glyph(w.status)));
  }

  pruneTabParents(sp) {
    const parents = shared("tab.parents");
    const liveTabs = new Set(sp.flatMap((s) => (s.tabs ?? []).map((t) => t.id)));
    const readyMachines = new Set([null, ...machines().filter((m) => m.layout === "ready").map((m) => m.name)]);
    const machineOf = (id) => (id.includes("/") ? id.split("/")[0] : null);
    if (parents && Object.keys(parents).length) {
      let dirty = false;
      const next = {};
      for (const [cid, pid] of Object.entries(parents)) {
        const ready = readyMachines.has(machineOf(cid)) && readyMachines.has(machineOf(pid));
        if (ready && (!liveTabs.has(cid) || !liveTabs.has(pid) || cid === pid)) {
          dirty = true;
          continue;
        }
        next[cid] = pid;
      }
      if (dirty) setShared("tab.parents", next);
    }
    if (this.subTabsFolded.size) {
      let foldedDirty = false;
      for (const id of [...this.subTabsFolded]) {
        if (readyMachines.has(machineOf(id)) && !liveTabs.has(id)) {
          this.subTabsFolded.delete(id);
          foldedDirty = true;
        }
      }
      if (foldedDirty) localStorage.setItem("subtabs.folded", JSON.stringify([...this.subTabsFolded]));
    }
  }

  render() {
    const t = theme();
    const collapsed = narrow();
    const palette = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
    const sp = spaces();
    this.pruneTabParents(sp);
    const ids = new Set(sp.map(p => p.id));
    const kept = Object.fromEntries(Object.entries(shared("space.colors") ?? {}).filter(([id]) => ids.has(id)));
    let changed = Object.keys(kept).length !== Object.keys(shared("space.colors") ?? {}).length;
    for (const p of sp) {
      if (kept[p.id] || p.name === "~") continue;
      const uses = c => Object.values(kept).filter(v => v === c).length;
      kept[p.id] = palette.reduce((best, c) => uses(c) < uses(best) ? c : best);
      changed = true;
    }
    if (changed) setShared("space.colors", kept);
    return v_flex().size_full().min_h(0).bg(t.chrome).text_size(14.5)
      .child(v_flex().flex_1().min_h(0).px(8).pb(14).overflow_y_scrollbar().mode("always")
        .on_window_mouse_up("left", (_e, cx) => {
          // Row handlers consume valid drops; clear any remaining gesture after dispatch.
          const d = this.drag;
          if (d) cx.timer.after(0, cx => { if (this.drag === d) { this.drag = null; cx.notify(); } });
        })
        .children(this.grouped(t, collapsed)));
  }
}
