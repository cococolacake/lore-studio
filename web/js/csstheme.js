// CSS themes: drop .css files or a .zip theme pack anywhere on Settings > Appearance (or click the drop
// zone to pick one) and they're installed into the data folder and switched on. The theme engine loads
// the one in use in theme.js. A pack is a folder of themes; a theme's id is "Pack/Theme" or just "Theme".
import { api } from "./api.js";
import { h, btn, toast, toastError, clear, modal, confirmBox, promptBox } from "./dom.js";
import { icon } from "./icons.js";
import { forgetCssTheme } from "./theme.js";

const NEW_PACK = "\u0000new";   // the "New pack…" choice; no real pack name can hold a NUL
const isCss = (f) => /\.css$/i.test(f.name) || f.type === "text/css";
const isZip = (f) => /\.zip$/i.test(f.name);
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
const kb = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const label = (id) => id.split("/").pop();
const base64 = (f) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(",")[1] || "");
  r.onerror = () => reject(r.error);
  r.readAsDataURL(f);
});

export function swatch(t) {
  const [a, b] = t.swatch || [];
  return h("span.css-sw", { style: { background: b ? `linear-gradient(135deg, ${a} 50%, ${b} 50%)` : a || "" } },
    a ? null : icon("palette"));
}

/** Ask what to do with a pack that's already installed: "update", "replace" or null. */
function askInstalled(pack) {
  return modal(`${pack} is already installed`,
    h("p.muted", { style: { margin: "0 0 var(--s2)" } },
      "Update replaces the themes that are in the .zip and keeps the rest. Replace removes the old pack first."),
    [{ label: "Cancel", kind: "ghost", value: null }, { label: "Replace pack", value: "replace" },
      { label: "Update pack", kind: "primary", value: "update" }]);
}

/** Ask where several dropped themes go: a pack name, "" for ungrouped, or null to cancel. */
async function askPack(n) {
  const inp = h("input.input", { value: "New pack" });
  setTimeout(() => inp.select(), 50);
  const r = await modal(`Put these ${n} themes in a pack?`, h("div.field", h("label", "Pack name"), inp),
    [{ label: "Leave ungrouped", kind: "ghost", value: "loose" }, { label: "Add to pack", kind: "primary", value: "pack" }]);
  if (r === "pack") return inp.value.trim() || "New pack";
  return r === "loose" ? "" : null;
}

/**
 * The drop zone and the installed CSS themes, grouped by pack.
 * getCurrent(): id of the CSS theme in use ("" = none). use(id): switch to it ("" = off).
 * Returns { el, refresh }; call refresh() when the theme in use changes elsewhere.
 */
export function cssThemes(ctx, { getCurrent, use }) {
  let list = ctx.boot.css_themes || [];
  const opened = new Map();   // pack -> open, once you've opened or closed it yourself
  const fileInput = h("input", { type: "file", accept: ".css,text/css,.zip", multiple: true, hidden: true,
    onchange: (e) => { addFiles([...e.target.files]); e.target.value = ""; } });
  const zone = h("div.css-drop", {
    role: "button", tabindex: "0", title: "Add CSS themes",
    onclick: pick, onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } },
  }, h("span.css-drop-ic", icon("upload")),
    h("div", h("b", "Drop .css themes or a .zip theme pack here"), h("div.small.muted", "or click to choose a file.")),
    fileInput);
  const rows = h("div.css-rows");
  const el = h("div.stack", zone, rows);

  async function pick() {
    if (!ctx.boot.native) { fileInput.click(); return; }   // the app window uses the system file picker
    try {
      const r = await api.import_css_theme();
      if (!r) return;
      if (r.exists) {
        const mode = await askInstalled(r.exists);
        if (mode) packDone(await api.add_css_pack({ path: r.path }, mode));
      } else if (r.pack) packDone(r);
      else done(r);
    } catch (e) { toastError(e); }
  }

  async function addZip(f) {
    const source = { name: f.name, data: await base64(f) };
    let r = await api.add_css_pack(source);
    if (r.exists) {
      const mode = await askInstalled(r.exists);
      if (!mode) return;
      r = await api.add_css_pack(source, mode);
    }
    packDone(r);
  }

  async function addFiles(files) {
    const zips = files.filter(isZip), css = files.filter(isCss);
    if (!zips.length && !css.length) {
      toast("Not a theme", "Drop a .css file or a .zip theme pack.", "warn", "alert");
      return;
    }
    for (const f of zips) {
      try { await addZip(f); } catch (e) { toastError(e); }
    }
    if (!css.length) return;
    const pack = css.length > 1 ? await askPack(css.length) : "";
    if (pack === null) return;
    let last = null;
    for (const f of css) {
      try {
        last = await api.add_css_theme(f.name, await f.text(), pack);
        forgetCssTheme(last.name);   // a theme dropped again with the same name replaces the old one
      } catch (e) { toastError(e); }
    }
    if (last) done(last, css.length);
  }

  function packDone(r) {
    list = ctx.boot.css_themes = r.themes;
    for (const t of list.find((p) => p.pack === r.pack)?.themes || []) forgetCssTheme(t.id);
    opened.set(r.pack, true);
    use(r.id);
    toast(`${r.pack} pack added`, `${r.count} ${r.count === 1 ? "theme" : "themes"}. Now using ${label(r.id)}.`, "good", "palette");
    refresh();
  }

  function done(r, n = 1) {
    list = ctx.boot.css_themes = r.themes;
    forgetCssTheme(r.name);   // a theme dropped again with the same name replaces the old one
    use(r.name);
    const title = n > 1 ? `${n} CSS themes added` : r.replaced ? `Replaced ${label(r.name)}` : "CSS theme added";
    toast(title, `Now using ${label(r.name)}.`, "good", "palette");
    refresh();
  }

  // After a rename, move or delete: the new list, forget cached CSS under the old ids, follow the theme in use.
  function changed(themes, oldIds, follow) {
    list = ctx.boot.css_themes = themes;
    oldIds.forEach(forgetCssTheme);
    const cur = getCurrent();
    if (cur && oldIds.includes(cur)) use(follow(cur));
    refresh();
  }

  async function renamePack(p) {
    const name = await promptBox(`Rename ${p.pack}`, "Pack name", p.pack);
    if (!name || name === p.pack) return;
    try {
      const r = await api.rename_css_pack(p.pack, name);
      opened.set(r.pack, opened.get(p.pack) ?? true);
      changed(r.themes, p.themes.map((t) => t.id), (cur) => `${r.pack}/${label(cur)}`);
    } catch (e) { toastError(e); }
  }

  async function deletePack(p) {
    const n = p.themes.length;
    if (!await confirmBox(`Delete ${p.pack}?`, `Its ${n} ${n === 1 ? "theme goes" : "themes go"} too.`, "Delete pack", true)) return;
    try { changed(await api.delete_css_pack(p.pack), p.themes.map((t) => t.id), () => ""); } catch (e) { toastError(e); }
  }

  async function exportPack(p) {
    try {
      const path = await api.export_css_pack(p.pack);
      toast(`Exported ${p.pack}`, path, "good", "download", 8000);
      api.open_folder(path).catch(toastError);
    } catch (e) { toastError(e); }
  }

  async function moveTheme(t) {
    const here = t.id.includes("/") ? t.id.split("/")[0] : "";
    const packs = list.map((p) => p.pack).filter((p) => p && p !== here);
    const sel = h("select.select",
      packs.map((p) => h("option", { value: p }, p)),
      here ? h("option", { value: "" }, "Ungrouped") : null,
      h("option", { value: NEW_PACK }, "New pack…"));
    const inp = h("input.input", { placeholder: "Pack name" });
    const newField = h("div.field", { class: sel.value === NEW_PACK ? "" : "hidden" }, h("label", "New pack name"), inp);
    sel.onchange = () => newField.classList.toggle("hidden", sel.value !== NEW_PACK);
    const ok = await modal(`Move ${t.name}`, h("div.stack.sm", h("div.field", h("label", "To"), sel), newField),
      [{ label: "Cancel", kind: "ghost", value: false }, { label: "Move", kind: "primary", value: true }]);
    if (!ok) return;
    const to = sel.value === NEW_PACK ? inp.value.trim() : sel.value;
    if (sel.value === NEW_PACK && !to) return;
    try {
      const r = await api.move_css_theme(t.id, to);
      if (to) opened.set(r.id.split("/")[0], true);
      changed(r.themes, [t.id], () => r.id);
    } catch (e) { toastError(e); }
  }

  async function remove(id) {
    try {
      list = ctx.boot.css_themes = await api.delete_css_theme(id);
      forgetCssTheme(id);
      if (getCurrent() === id) use("");
      refresh();
    } catch (e) { toastError(e); }
  }

  function row(t, cur) {
    return h("div.list-row",
      swatch(t),
      h("div", { style: { flex: 1, minWidth: 0 } }, h("div", { style: { fontWeight: 500 } }, t.name),
        h("div.small.faint", t.light_only ? `Light only · ${kb(t.size)}` : kb(t.size))),
      t.id === cur
        ? [h("span.chip.accent", h("span.dot"), "In use"), btn("Turn off", { kind: "ghost", size: "sm", onclick: () => { use(""); refresh(); } })]
        : btn("Use", { size: "sm", icon: "check", onclick: () => { use(t.id); refresh(); } }),
      btn("", { kind: "ghost", size: "sm", icon: "move", title: `Move ${t.name} to another pack`, onclick: () => moveTheme(t) }),
      btn("", { kind: "ghost", size: "sm", icon: "trash", title: `Delete ${t.name}`, onclick: () => remove(t.id) }));
  }

  function group(p, cur) {
    const holdsCurrent = p.themes.some((t) => t.id === cur);
    return h("details.css-pack", {
      open: opened.get(p.pack) ?? holdsCurrent,
      ontoggle: (e) => opened.set(p.pack, e.target.open),
    }, h("summary", icon(p.pack ? "folder" : "palette"), h("b", p.pack || "Ungrouped"),
      h("span.small.faint", `${p.themes.length} ${p.themes.length === 1 ? "theme" : "themes"}`),
      h("span.css-sw-row", p.themes.filter((t) => t.swatch?.length).slice(0, 12).map(swatch)),
      holdsCurrent ? h("span.chip.accent", h("span.dot"), "In use") : null),
    h("div.css-pack-rows",
      p.pack ? h("div.row.css-pack-actions",
        btn("Rename", { kind: "ghost", size: "sm", icon: "rename", onclick: () => renamePack(p) }),
        btn("Export .zip", { kind: "ghost", size: "sm", icon: "download", onclick: () => exportPack(p) }),
        btn("Delete pack", { kind: "ghost", size: "sm", icon: "trash", onclick: () => deletePack(p) })) : null,
      p.themes.map((t) => row(t, cur))));
  }

  function refresh() {
    const cur = getCurrent() || "";
    const onlyLoose = list.length === 1 && !list[0].pack;
    clear(rows, onlyLoose ? list[0].themes.map((t) => row(t, cur)) : list.map((p) => group(p, cur)));
  }

  // Drop anywhere on the page: the zone lights up while a file is held over the window.
  let depth = 0;
  const on = {
    dragenter: (e) => { if (!hasFiles(e)) return; depth++; zone.classList.add("over"); },
    dragleave: (e) => { if (!hasFiles(e)) return; if (--depth <= 0) { depth = 0; zone.classList.remove("over"); } },
    dragover: (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; } },
    drop: (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); depth = 0; zone.classList.remove("over");
      addFiles([...e.dataTransfer.files]);
    },
  };
  for (const [ev, fn] of Object.entries(on)) document.addEventListener(ev, fn);
  ctx.onLeave(() => { for (const [ev, fn] of Object.entries(on)) document.removeEventListener(ev, fn); });

  refresh();
  return { el, refresh };
}
