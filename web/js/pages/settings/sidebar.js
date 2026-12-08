// Settings → Appearance → Sidebar: hide, reorder and regroup the rail's pages, and hide its bottom buttons.
import Sortable from "../../vendor/sortable.esm.js";
import { h, btn, card, clear, toastError } from "../../dom.js";
import { icon } from "../../icons.js";
import { checkEl } from "../../components.js";
import { aiOff } from "../../ai.js";
import { railLayout, BUTTONS } from "../../sidebar.js";

export function sidebarCard(ctx) {
  let sidebar = structuredClone(ctx.boot.settings.sidebar || {});
  let sortables = [];
  const lists = h("div.railcfg-groups");
  const buttons = h("div.railcfg-buttons");
  let saveTimer = null;
  // held Alt+arrows fire saves faster than they finish, and they could land out of order
  const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => ctx.saveSettings({ sidebar }).catch(toastError), 250); };
  const show = (id, on) => {
    const hidden = new Set(sidebar.hidden || []);
    if (on) hidden.delete(id); else hidden.add(id);
    sidebar.hidden = [...hidden];
    save();
  };
  // the order is read back from the lists, so dragging and Alt+arrows save the same way
  const sync = () => {
    sidebar.groups = Object.fromEntries([...lists.querySelectorAll(".railcfg-list")].map((l) => [l.dataset.group, [...l.children].map((r) => r.dataset.page)]));
    save();
  };
  const move = (row, up) => {
    const sib = up ? row.previousElementSibling : row.nextElementSibling;
    const all = [...lists.querySelectorAll(".railcfg-list")];
    const next = all[all.indexOf(row.parentElement) + (up ? -1 : 1)];
    if (!sib && !next) return false;
    const focused = document.activeElement;
    if (sib) sib[up ? "before" : "after"](row);
    else next[up ? "append" : "prepend"](row);
    focused.focus();
    sync();
    return true;
  };

  const row = (p) => {
    const off = p.id === "chat" && aiOff();
    return h("div.railcfg-row", { "data-page": p.id, class: off ? "off" : "",
      onkeydown: (e) => {
        if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown") && move(e.currentTarget, e.key === "ArrowUp")) e.preventDefault();
      } },
      h("button.railcfg-grip", { type: "button", title: "Drag to move. Alt+Up and Alt+Down move it too.", "aria-label": `Move ${p.label}`,
        "aria-keyshortcuts": "Alt+ArrowUp Alt+ArrowDown" }, icon("move")),
      checkEl(!sidebar.hidden?.includes(p.id), (on) => show(p.id, on), h("span.railcfg-name", icon(p.icon), p.label)),
      off ? h("span.small.faint", "AI is off") : null);
  };

  function draw() {
    for (const s of sortables) s.destroy();
    clear(lists, railLayout(sidebar).map(([id, label, ids]) => h("div.railcfg-group",
      h("div.railcfg-glbl", label),
      h("div.railcfg-list", { "data-group": id }, ids.map((pid) => row(ctx.pages.find((p) => p.id === pid)))))));
    sortables = [...lists.querySelectorAll(".railcfg-list")].map((l) => new Sortable(l, {
      group: "sidebar", handle: ".railcfg-grip", animation: 150, forceFallback: true, fallbackOnBody: true, fallbackTolerance: 4, ghostClass: "be-ghost", onEnd: sync }));
    clear(buttons, BUTTONS.map(([id, label]) => checkEl(!sidebar.hidden?.includes(id), (on) => show(id, on), label)));
  }
  draw();

  return card({ title: "Sidebar", actions: btn("Reset to default", { size: "sm", kind: "ghost", onclick: () => { sidebar = {}; save(); draw(); } }) },
    lists, h("p.small.muted.railcfg-sub", "Bottom buttons"), buttons);
}
