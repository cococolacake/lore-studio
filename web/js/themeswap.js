// Quick theme swap: a palette button in the rail lists the CSS theme packs without opening Settings,
// and Ctrl+. / Ctrl+Shift+. step through the pack in use.
import { h, toast, toastError, clear } from "./dom.js";
import { icon } from "./icons.js";
import { swatch } from "./csstheme.js";
import { getTheme } from "./theme.js";

const packOf = (list, id) => list.find((p) => p.themes.some((t) => t.id === id));
// the theme as last applied, which includes changes Settings > Appearance hasn't saved yet
const applied = (ctx) => getTheme() || ctx.boot.settings.theme;

/** The theme `step` places from `id` in its pack, wrapping around. With none in use, the first pack's first theme. */
export function nextTheme(list, id, step) {
  const pack = packOf(list, id);
  if (!pack) return list[0]?.themes[0]?.id || "";
  const i = pack.themes.findIndex((t) => t.id === id), n = pack.themes.length;
  return pack.themes[(i + step + n) % n].id;
}

/** A random theme from the pack in use (or the first pack), never the one in use. "" when there's no other. */
export function surprise(list, id, rand = Math.random) {
  const others = (packOf(list, id) || list[0])?.themes.filter((t) => t.id !== id) || [];
  return others.length ? others[Math.floor(rand() * others.length)].id : "";
}

async function useTheme(ctx, id) {
  try {
    await ctx.saveSettings({ theme: { ...applied(ctx), css: id } });
    window.dispatchEvent(new CustomEvent("themeswap", { detail: id }));   // Settings > Appearance keeps its own copy
  } catch (e) { toastError(e); }
}

let menu = null;
function close() {
  menu?.remove();
  menu = null;
  document.removeEventListener("mousedown", outside, true);
}
// The rail is redrawn when the theme changes, so the button is found again rather than kept.
const railButton = () => document.querySelector(".rail-btn[aria-haspopup=menu]");
function outside(e) {
  if (menu && !menu.contains(e.target) && !railButton()?.contains(e.target)) close();
}

/** Open (or close) the theme menu beside the rail button `anchor`. It stays open so themes can be tried one after another. */
export function themeMenu(ctx, anchor) {
  if (menu) { close(); return; }
  const list = ctx.boot.css_themes || [];
  const redraw = () => {
    draw();
    (menu.querySelector("[aria-checked=true]") || menu.querySelector("button"))?.focus();
  };
  const choose = async (id) => { await useTheme(ctx, id); redraw(); };
  const draw = () => {
    const cur = applied(ctx).css || "";
    const home = packOf(list, cur) || list[0];
    const item = (t) => h("button.be-menu-item", { type: "button", role: "menuitemradio", "aria-checked": String(t.id === cur), class: t.id === cur ? "on" : "",
      onclick: () => choose(t.id) }, swatch(t), h("span", t.name), t.id === cur ? icon("check") : null);
    const title = (p) => p.pack || "Ungrouped";
    const pick = surprise(list, cur);
    clear(menu,
      h("div.be-menu-group", title(home)), home.themes.map(item),
      list.filter((p) => p !== home).map((p) => h("details.ts-pack", h("summary.be-menu-item", icon(p.pack ? "folder" : "palette"), h("span", title(p))), p.themes.map(item))),
      h("div.ts-foot",
        h("button.be-menu-item", { type: "button", disabled: !pick, onclick: () => choose(surprise(list, applied(ctx).css || "")) },
          icon("dice"), h("span", "Surprise me")),
        cur ? h("button.be-menu-item", { type: "button", onclick: () => choose("") }, icon("x"), h("span", "Turn off theme")) : null));
  };
  menu = h("div.be-menu.ts-menu", { role: "menu", "aria-label": "CSS themes" });
  menu._redraw = redraw;
  menu.addEventListener("keydown", (e) => {
    const all = [...menu.querySelectorAll("button:not(:disabled), summary")].filter((b) => b.offsetParent);
    const i = all.indexOf(document.activeElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); all[(i + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]?.focus(); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); railButton()?.focus(); }
  });
  draw();
  document.body.append(menu);
  const r = anchor.getBoundingClientRect();
  menu.style.left = `${r.right + 8}px`;
  menu.style.top = `${Math.max(8, Math.min(r.top, window.innerHeight - menu.offsetHeight - 8))}px`;
  document.addEventListener("mousedown", outside, true);
  menu.querySelector("button")?.focus();
}

/** Ctrl+. (Cmd+. on a Mac) for the next theme in the pack in use, with Shift for the one before. Not while typing. */
export function installThemeKeys(ctx) {
  const isMac = /Mac/.test(navigator.platform);
  let shown = null;
  document.addEventListener("keydown", async (e) => {
    if (e.code !== "Period" || !(isMac ? e.metaKey : e.ctrlKey) || e.altKey) return;
    if (e.target.closest?.("input, textarea, select, [contenteditable]")) return;
    const list = ctx.boot.css_themes || [];
    const id = nextTheme(list, applied(ctx).css || "", e.shiftKey ? -1 : 1);
    if (!id) return;
    e.preventDefault();
    await useTheme(ctx, id);
    menu?._redraw();
    shown?.remove();   // stepping quickly shows one toast, not a stack
    shown = toast(id.split("/").pop(), "", "", "palette", 1800);
  });
}
