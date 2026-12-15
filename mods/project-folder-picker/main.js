import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, exec, props, run, theme, window } from "herdr";

const listDirectories = `import json, os, sys
raw = (sys.argv[1] if len(sys.argv) > 1 else "").strip()
path = os.path.abspath(os.path.expanduser(raw or "~"))
names = []
with os.scandir(path) as entries:
    for entry in entries:
        if entry.name.startswith("."):
            continue
        try:
            if entry.is_dir():
                names.append(entry.name)
        except OSError:
            continue
print(json.dumps({"path": path, "parent": os.path.dirname(path), "names": sorted(names, key=str.casefold)}))`;

export default class FolderPicker extends View {
  init(_props, cx) {
    this.location = null;
    this.load(props()?.root || "", cx);
  }

  load(path, cx) {
    if (this.loading) return;
    this.loading = true;
    this.error = "";
    cx.notify();
    cx.spawn(async cx => {
      try {
        const on = props()?.machine || undefined;
        const py = on ? "python3" : "/usr/bin/python3";
        const r = await exec(py, ["-c", listDirectories, path], { on, timeout: 15000 });
        if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || "目录读取失败");
        this.location = JSON.parse(r.stdout);
      } catch (error) {
        this.error = String(error);
      }
      this.loading = false;
      cx.notify();
    });
  }

  render() {
    const t = theme(), loc = this.location;
    const machine = props()?.machine || "";
    const row = (id, label, action) => div().id(id).h(30).flex_none().px(8).rounded(5).flex().items_center()
      .cursor_pointer().hover(s => s.bg(t.hover)).on_click(action).child(label);
    return v_flex().size_full().p(14).gap(5).bg(t.popover).text_color(t.foreground)
      .child(div().font_semibold().child("选择项目文件夹 · " + (machine || (window()?.platform === "macos" ? "mac" : "local"))))
      .child(div().truncate().text_color(t.muted).child(loc?.path ?? (props()?.root || "主目录")))
      .when(Boolean(loc && loc.parent !== loc.path), el => el.child(row("parent", "↑  上一级", (_e, cx) => this.load(loc.parent, cx))))
      .when(Boolean(this.error), el => el.child(h_flex().items_center().justify_between().gap(8)
        .child(div().flex_1().min_w(0).truncate().text_color(t.blocked).child(this.error))
        .child(row("go-home", "回到主目录", (_e, cx) => this.load("", cx)))))
      .child(v_flex().id("folders").flex_1().min_h(0).overflow_y_scrollbar()
        .when(this.loading, el => el.child(div().child("正在读取…")))
        .when(!this.loading && loc, el => el.children(loc.names.map(name =>
          row("dir-" + name, name + "/", (_e, cx) => this.load((loc.path === "/" ? "" : loc.path) + "/" + name, cx)))))
        .when(!this.loading && loc && !loc.names.length, el => el.child(div().text_color(t.muted).child("没有可见的子文件夹"))))
      .child(h_flex().justify_end().gap(8)
        .child(row("cancel", "取消", () => closeOverlay(props().overlay)))
        .when(Boolean(loc && !this.loading && !this.error), el => el.child(row("choose", "选择当前文件夹", () => {
          run("space.new", { machine, folder: loc.path });
          closeOverlay(props().overlay);
        }))));
  }
}
