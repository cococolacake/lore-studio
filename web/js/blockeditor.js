// The block editor: a session plan as blocks you type in, drag around and drop into columns.
// The plan stays Markdown (see planblocks.js); this is a second view of the same text.
import Sortable from "./vendor/sortable.esm.js";
import { api } from "./api.js";
import { h, btn, clear, modal, toast, toastError, store } from "./dom.js";
import { icon } from "./icons.js";
import { parsePlan, parsePage, parseBlocks, dumpPlan, dumpBlocks, frontGet, frontSet, SCENE_KINDS, sceneKind } from "./planblocks.js";
import { vaultForm, VAULT_KINDS, VAULT_FIELDS } from "./vault.js";
import { CUE_VERBS, parseCue, dumpCue, choices, resolve } from "./cues.js";

// type: [name, icon, hint shown while the block is empty, hint for the line beside the name]
const KINDS = {
  text: ["Text", "edit", "Notes for you. Type / for other blocks."],
  read: ["Read aloud", "feather", "Describe what they see.\nSomeone: \"A line of dialogue.\"\n~ A check: Wisdom (Perception), DC 13.", "Label (optional)"],
  divine: ["Divine voice", "sparkle", "Someone: \"Words in gold.\"", "Label (optional)"],
  lines: ["Things they might say", "list", "One line each."],
  note: ["Note / secret", "lock", "**Secret.** Something the players don't know yet."],
  pc: ["Character card", "heart", "~ Theme: what this scene asks of them\n- A beat for this character.", "Character's name"],
  act: ["Menu item", "box", "What can happen here.", "Place or activity | one-line description"],
  stat: ["Stat block", "claw", "**Scimitar.** +4 to hit, 1d6+2 slashing.", "Name | Small humanoid · AC 15 · HP 21"],
  cast: ["Cast", "users", "**The Lantern Watch** Jane Roe (scout), John Doe (fighter)"],
  image: ["Picture", "image"],
  columns: ["Columns", "columns"],
  vault: ["From the vault", "book"],
  cue: ["Foundry cue", "play", "", "What the button says, like: Enter the inn"],
  gm: ["GM only", "lock", "Something only you see. Players never do.", "Label (optional)"],
  callout: ["Callout", "info", "A highlighted aside.", "Title (optional)"],
};
const fenced = (type, body = "") => () => ({ type, arg: "", body });
// the block list, in the groups it's shown in: [name, icon, what makes the block, group]
const of = (group, key, make = fenced(key)) => [KINDS[key][0], KINDS[key][1], make, group];
const PALETTE = [
  of("Writing", "text"), of("Writing", "read"), of("Writing", "divine"),
  ["NPC lines", "list", fenced("text", "- **When asked about…**\n  > Something they might say.\n  > Another option."), "Writing"],
  of("Writing", "note"), ["Table", "grid", fenced("text", "| Item | Price | Notes |\n|---|---|---|\n|  |  |  |"), "Writing"],
  of("Layout", "columns", () => ({ type: "columns", cols: [{ title: "", blocks: [] }, { title: "", blocks: [] }] })), of("Layout", "image", null),
  of("People and fights", "pc"), of("People and fights", "act"), of("People and fights", "stat"), of("People and fights", "cast"),
  of("Foundry", "cue"),
];

// lore pages get their own short list: what the page viewer knows how to show
const PAGE_PALETTE = [
  ["text", fenced("text")], ["Heading", "hash", fenced("text", "## Heading")], ["gm", fenced("gm")], ["callout", fenced("callout")],
  ["Table", "grid", fenced("text", "| Name | Notes |\n|---|---|\n|  |  |")], ["List of subpages", "list", fenced("text", "{{children}}")],
  ["image", null], ["columns", () => ({ type: "columns", cols: [{ title: "", blocks: [] }, { title: "", blocks: [] }] })],
].map((p) => (p.length === 2 ? [KINDS[p[0]][0], KINDS[p[0]][1], p[1]] : p));

// {kind:Name} links that run in Foundry from live mode: [name in the block list, icon, kind, what the box asks for]
const LINKS = [
  ["Foundry link: sound or music", "volume", "sound", "A playlist or a track in Foundry"],
  ["Foundry link: scene", "flag", "scene", "A scene in Foundry"],
  ["Foundry link: monster or NPC", "claw", "actor", "An actor in Foundry"],
  ["Foundry link: roll table", "dice", "table", "A roll table in Foundry, or a lore page tagged #table"],
  ["Foundry link: handout", "image", "handout", "One of your handouts"],
  ["Encounter", "claw", "encounter", "One of your encounters from the Monsters page"],
];

const LINK = /^\{(actor|monster|table|scene|sound|playlist|handout|encounter):\s*([^{}]+?)\s*\}$/;
/** A text block that is one Foundry link and nothing else shows as a chip, and can be dropped into another block's text. */
const linkOf = (b) => (b.type === "text" ? b.body.trim().match(LINK) : null);

const autoGrows = CSS.supports("field-sizing", "content");
const add = (el, ...kids) => el.append(...kids.flat().filter(Boolean));

/**
 * blockEditor({ text, sid, onChange, onlyScene, vault }) -> { el, getText, setText, insertMarkdown, undo, destroy }
 * onlyScene: show just the nth scene that has a heading (live mode rearranges one scene at a time).
 * vault: show the GM vault's shelf, to drag NPCs, items and shops into scenes.
 * page: the text is a lore page, not a plan: one run of blocks, each with a GM only switch.
 * onType(textarea) and onKey(event, textarea) let the page add to typing (lore's [[link]] suggestions); onKey returns true when it took the key.
 * addImage(dataUrl) saves a picture and answers with the address to write for it; without it there's no Picture block.
 */
export function blockEditor({ text, sid, onChange, onlyScene = null, vault = false, page = false, onType, onKey, addImage }) {
  const foldKey = `planFolded:${sid}`;
  const folded = new Set(store.get(foldKey, []));
  const parse = page ? parsePage : parsePlan;
  let doc = parse(text);
  let sortables = [], menu = null, focusOn = null, lastArr = null;
  let vaultList = null, vaultById = new Map(), lastArea = null;
  const dragging = { animation: 150, forceFallback: true, fallbackOnBody: true, fallbackTolerance: 4, swapThreshold: 0.65, ghostClass: "be-ghost" };
  const undoStack = [];
  const root = h(page ? "div.be.be-page" : "div.be");
  let shelfSortable = null;

  const changed = () => onChange?.(dumpPlan(doc));
  const snapshot = () => {
    const now = dumpPlan(doc);
    if (undoStack.at(-1) !== now) undoStack.push(now);
    if (undoStack.length > 100) undoStack.shift();
  };
  function undo() {
    const now = dumpPlan(doc);
    let was = undoStack.pop();
    if (was === now) was = undoStack.pop();
    if (was == null) return;
    doc = parse(was);
    draw();
    changed();
  }
  function mutate(fn) {
    snapshot();
    fn();
    draw();
    changed();
  }
  function undoToast(what) {
    const t = toast(what, "", "", "trash", 6000);
    t.insertBefore(btn("Undo", { size: "sm", onclick: () => { undo(); t.remove(); } }), t.lastChild);
  }

  // matches the scenes Python numbers: a heading marked {intro} isn't one of them
  const headed = () => doc.scenes.filter((s) => s.title != null && !/\bintro\b/.test(s.attrs));
  const shownScenes = () => (onlyScene == null ? doc.scenes : [headed()[onlyScene]].filter(Boolean));
  function* lists(blocks) {
    yield blocks;
    for (const b of blocks) if (b.type === "columns") for (const c of b.cols) yield* lists(c.blocks);
  }
  /** Where a block from the toolbar goes: the list the cursor was last in, else the end of the last scene to play. */
  function target() {
    for (const s of shownScenes()) for (const l of lists(s.blocks)) if (l === lastArr) return l;
    const scenes = shownScenes().filter((s) => sceneKind(s.attrs) !== "always");
    if (!scenes.length) doc.scenes.push(scenes[0] = { title: "Opening", attrs: "", blocks: [] });
    return scenes.at(-1).blocks;
  }

  // ---- adding blocks ------------------------------------------------------------------------

  function closeMenu() {
    const was = menu;
    menu = null;            // first, so the focus leaving the menu as it goes doesn't close it twice
    was?.remove();
    document.removeEventListener("mousedown", outside, true);
  }
  let shutBy = null;      // the handle whose own click just closed its menu, so that click doesn't open it again
  const outside = (e) => {
    if (!menu || menu.contains(e.target)) return;
    shutBy = menu._anchor?.contains(e.target) ? menu._anchor : null;
    closeMenu();
  };

  /** The block list, under `anchor`. pick(block) gets the new block. */
  function openMenu(anchor, pick) {
    closeMenu();
    let shown = [], at = 0;
    const list = h("div.be-menu-list", { role: "listbox" });
    const filter = h("input.input.sm", { placeholder: "Find a block…", "aria-label": "Find a block" });
    const choose = async ([name, , make]) => {
      closeMenu();
      const b = make ? await make() : await pickImage();
      if (b) pick(b, name);
    };
    const drawList = () => {
      const q = filter.value.trim().toLowerCase();
      shown = [...(page ? PAGE_PALETTE : PALETTE).filter((p) => p[2] || addImage), ...(page ? [] : LINKS.map(([name, ic, kind, ask]) => [name, ic, () => pickLink(kind, name, ask), "Foundry"])),
        ...(vaultList || []).map((e) => [e.title, VAULT_KINDS[e.kind][1], () => vaultRef(e.id), "GM vault"])].filter(([name]) => name.toLowerCase().includes(q));
      at = Math.min(at, Math.max(0, shown.length - 1));
      const item = (p) => { const i = shown.indexOf(p); return h("button.be-menu-item", { type: "button", role: "option", class: i === at ? "on" : "", "aria-selected": i === at,
        onclick: () => choose(p), onmousemove: () => { if (at !== i) { at = i; drawList(); } } }, icon(p[1]), h("span", p[0])); };
      // each group is a column of its own, so the whole list shows without scrolling
      const groups = [...new Set(shown.map((p) => p[3] || ""))];
      list.classList.toggle("grouped", groups.length > 1);
      clear(list, shown.length ? groups.map((g) => h("div.be-menu-col", g ? h("div.be-menu-group", g) : null, shown.filter((p) => (p[3] || "") === g).map(item)))
        : h("p.small.faint", { style: { margin: "var(--s2)" } }, "No block by that name."));
    };
    filter.addEventListener("input", () => { at = 0; drawList(); });
    filter.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); at = (at + (e.key === "ArrowDown" ? 1 : shown.length - 1)) % (shown.length || 1); drawList(); list.querySelectorAll("button")[at]?.scrollIntoView({ block: "nearest" }); }
      else if (e.key === "Enter" && shown[at]) { e.preventDefault(); choose(shown[at]); }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeMenu(); anchor.focus(); }
    });
    menu = h("div.be-menu", { role: "dialog", "aria-label": "Add a block" }, filter, list);
    drawList();
    document.body.append(menu);
    const r = anchor.getBoundingClientRect(), mh = menu.offsetHeight;
    menu.style.left = Math.max(8, Math.min(r.left, window.innerWidth - menu.offsetWidth - 8)) + "px";
    // below the button when it fits, else above, else wherever it's all on screen
    menu.style.top = Math.max(8, r.bottom + mh + 8 <= window.innerHeight ? r.bottom + 4 : r.top - mh - 4 > 0 ? r.top - mh - 4 : window.innerHeight - mh - 8) + "px";
    document.addEventListener("mousedown", outside, true);
    filter.focus();
  }

  /** Ask which sound, scene, actor, table or handout, from what Foundry and Lore Studio have. Gives a text block holding the link. */
  async function pickLink(kind, title, ask) {
    const [inv, tables, handouts] = await Promise.all([api.foundry_inventory().catch(() => ({})),
      kind === "table" ? api.random_tables().catch(() => []) : [], kind === "handout" ? api.handouts().catch(() => []) : kind === "encounter" ? api.encounters().catch(() => []) : []]);
    const names = { sound: (inv.playlists || []).flatMap((pl) => [pl.name, ...pl.sounds.map((so) => so.name)]), scene: (inv.scenes || []).map((x) => x.name),
      actor: (inv.actors || []).map((x) => x.name), table: [...tables.map((x) => x.title), ...(inv.tables || []).map((x) => x.name)], handout: handouts.map((x) => x.title), encounter: handouts.map((x) => x.name) }[kind];
    const name = h("input.input", { list: "be-link-names", placeholder: ask, "aria-label": ask });
    setTimeout(() => name.focus(), 50);
    const ok = await modal(title, h("div.stack.sm", name, h("datalist#be-link-names", [...new Set(names)].map((n) => h("option", { value: n }))),
      h("p.tiny.faint", { style: { margin: 0 } }, names.length ? "Pick one or type a name. It becomes a button in live mode."
        : kind === "handout" ? "No handouts yet. Type the name of one you'll make." : kind === "encounter" ? "No encounters yet. Make one on the Monsters page, or type the name of one you'll make." : "Foundry isn't connected, so type the name as it is in Foundry.")),
    [{ label: "Cancel", kind: "ghost", value: false }, { label: "Add", kind: "primary", icon: "plus", value: true }]);
    const picked = name.value.replace(/[{}]/g, "").trim();
    return ok && picked ? { type: "text", arg: "", body: `{${kind}:${picked}}` } : null;
  }

  /** A short menu of things to do, under `anchor`: [[label, icon, do it], ...]. */
  function actions(anchor, items) {
    const again = shutBy === anchor;
    shutBy = null;
    closeMenu();
    if (again) return;
    menu = h("div.be-menu", { role: "menu" }, items.filter(Boolean).map(([label, ic, run]) =>
      h("button.be-menu-item", { type: "button", role: "menuitem", onclick: () => { closeMenu(); run(); } }, icon(ic), h("span", label))));
    menu.addEventListener("keydown", (e) => {
      const all = [...menu.children], i = all.indexOf(document.activeElement);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); all[(i + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length].focus(); }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeMenu(); anchor.focus(); }
    });
    menu._anchor = anchor;
    menu.addEventListener("focusout", (e) => { if (menu && !menu.contains(e.relatedTarget)) closeMenu(); });
    document.body.append(menu);
    const r = anchor.getBoundingClientRect();
    menu.style.left = Math.max(8, r.left) + "px";
    menu.style.top = Math.min(r.bottom + 4, window.innerHeight - menu.offsetHeight - 8) + "px";
    document.addEventListener("mousedown", outside, true);
    menu.firstChild.focus();
  }

  // ---- the at-a-glance list: "- branch: The offer | 20 min" lines, as a form -----------------

  const GLANCE = /^\s*[-*]\s+(?:(branch|free):\s*)?(.+?)\s*\|\s*(.*?)\s*$/;
  /** The rows of a text block that is all timed lines, or null when it's anything else (then it stays plain text). */
  function glanceRows(b) {
    if (b.type !== "text") return null;
    const rows = b.body.split("\n").filter((l) => l.trim()).map((l) => l.match(GLANCE));
    return rows.length && rows.every(Boolean) ? rows.map((m) => ({ kind: m[1] || "", text: m[2], time: m[3] })) : null;
  }
  function glanceBlock(el, b, del) {
    const rows = glanceRows(b);
    const write = (redraw) => {
      b.body = rows.map((r) => `- ${r.kind ? r.kind + ": " : ""}${r.text.replace(/[|\n]/g, " ").trim() || "Scene"} | ${r.time.replace(/[|\n]/g, " ").trim()}`).join("\n");
      if (redraw) draw();
      changed();
    };
    el.classList.add("be-glance");
    add(el, h("div.be-head", h("span.be-kind", icon("clock"), "Timed list"), h("div.spacer"), del),
      rows.map((r) => h("div.be-cue-row",
        h("select.select.sm", { "aria-label": "Kind of line", onchange: (e) => { snapshot(); r.kind = e.target.value; write(false); } },
          [["", "Scene"], ["branch", "Branch"], ["free", "Free time"]].map(([k, label]) => h("option", { value: k, selected: k === r.kind }, label))),
        h("input.input.sm.grow", { value: r.text, placeholder: "What happens", "aria-label": "What happens", onfocus: snapshot, oninput: (e) => { r.text = e.target.value; write(false); } }),
        h("input.input.sm.be-time", { value: r.time, placeholder: "15 min", "aria-label": "How long", onfocus: snapshot, oninput: (e) => { r.time = e.target.value; write(false); } }),
        rows.length > 1 ? btn("", { icon: "x", size: "sm", kind: "ghost", title: "Remove this line", onclick: () => { snapshot(); rows.splice(rows.indexOf(r), 1); write(true); } }) : null)),
      h("div.row", btn("Add a line", { icon: "plus", size: "sm", kind: "ghost", onclick: () => { snapshot(); rows.push({ kind: "", text: "", time: "" }); write(true); } })));
  }

  const readFile = (file) => new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(file);
  });
  async function imageBlock(file) {
    try { return { type: "image", alt: "", src: await addImage(await readFile(file)) }; } catch (e) { toastError(e); return null; }
  }
  function pickImage() {
    return new Promise((resolve) => {
      const inp = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp,image/avif,image/gif" });
      inp.addEventListener("change", async () => resolve(inp.files[0] ? await imageBlock(inp.files[0]) : null));
      inp.addEventListener("cancel", () => resolve(null));
      inp.click();
    });
  }
  const imageUrl = (src) => (src.startsWith("images/") ? `/c/sessions/${encodeURIComponent(sid)}/${src}` : src);

  const addButton = (arr) => {
    const b = btn("Add a block", { icon: "plus", size: "sm", kind: "ghost", onclick: () => openMenu(b, (made) => {
      // a link picked while the cursor was in this list's text goes in at the cursor; anything else is a new block
      const at = linkOf(made) && lastArea?.el.isConnected && arr.includes(lastArea.block) ? lastArea : null;
      if (!at) return mutate(() => { arr.push(made); focusOn = made; });
      snapshot();
      const before = at.el.value.slice(0, at.el.selectionStart);
      at.el.setRangeText((before && !/\s$/.test(before) ? " " : "") + made.body, at.el.selectionStart, at.el.selectionEnd, "end");
      at.el.dispatchEvent(new Event("input"));
      at.el.focus();
    }) });
    b.classList.add("be-add");
    return b;
  };

  // ---- the GM vault: a shelf of entries to drag in, and the blocks that point at them --------

  const shelfList = h("div.be-shelf-list");
  const shelf = h("div.be-shelf", h("div.be-head", h("span.be-kind", icon("book"), "GM vault"), h("div.spacer"),
    ["npc", "item", "shop", "place", "faction"].map((k) => btn(VAULT_KINDS[k][0], { icon: "plus", size: "sm", kind: "ghost", title: `Make a new ${VAULT_KINDS[k][0].toLowerCase()} in the vault`,
      onclick: async () => { const e = await vaultForm({ kind: k }); if (e) { await loadVault(); addRef(e.id); } } }))), shelfList);
  function drawShelf() {
    clear(shelfList, vaultList?.length ? vaultList.map((e) => {
      const chip = h("button.be-chip", { type: "button", title: `${e.maps?.length ? `On the map: ${e.maps.join(", ")}. ` : ""}Drag into a scene, or click to add it where the cursor last was`,
        onclick: () => addRef(e.id) }, icon(VAULT_KINDS[e.kind][1]), h("span", e.title), e.maps?.length ? icon("map") : null);
      chip._block = { type: "vault", arg: e.id, body: "" };
      return chip;
    }) : h("p.small.faint", { style: { margin: 0 } }, vaultList ? "Nothing here yet. Make an NPC, an item or a shop, then drop it into a scene." : "Loading…"));
  }
  async function loadVault() {
    vaultList = await api.vault_list().catch(() => []);
    vaultById = new Map(vaultList.map((e) => [e.id, e]));
    drawShelf();
    if ([...root.querySelectorAll(".be-vault")].length) draw();
  }
  /** What an entry was changed to in the latest earlier session carries over to this one. */
  async function carryOver(b) {
    const md = await api.vault_ref(sid, b.arg).catch(() => "");
    const body = md.split("\n").slice(1, -2).join("\n");
    if (!body || b.body) return;
    b.body = body;
    draw();
    changed();
  }
  function vaultRef(pid) {
    const b = { type: "vault", arg: pid, body: "" };
    carryOver(b);
    return b;
  }
  function addRef(pid) {
    const arr = target(), b = vaultRef(pid);
    mutate(() => { arr.push(b); focusOn = b; });
  }
  function vaultBlock(el, b, del) {
    const e = vaultById.get(b.arg);
    if (!e) {
      return add(el, h("div.be-head", h("span.be-kind", icon("book"), "From the vault"), h("b.grow", b.arg.split("/").pop()), del),
        h("p.small.faint", { style: { margin: 0 } }, vaultList ? "Not in the vault any more." : "Loading…"));
    }
    const line = (k) => new RegExp(`^\\s*${k}\\s*:\\s*(.*)$`, "i");
    const tweaked = (k) => b.body.split("\n").map((l) => l.match(line(k))).find(Boolean)?.[1] || "";
    // one line changes; anything else written in the block stays as it is
    const tweak = (k, v) => {
      const lines = b.body.split("\n").filter((l) => !line(k).test(l) && l.trim());
      if (v.trim()) lines.push(`${k}: ${v.trim().replace(/\s+/g, " ")}`);
      b.body = lines.join("\n");
      changed();
    };
    const [kindName, ic] = VAULT_KINDS[e.kind];
    add(el, h("div.be-head", h("span.be-kind", icon(ic), kindName), h("b.grow", e.title),
      btn("Edit", { icon: "edit", size: "sm", kind: "ghost", title: "Change it in the vault, for every session", onclick: async () => { if (await vaultForm(e)) { await loadVault(); changed(); } } }), del),
    e.kind === "npc" ? [h("div.be-tweaks", VAULT_FIELDS.npc.map(([k, label]) => h("label.be-tweak", h("span", label),
      h("input.be-label", { value: tweaked(k), placeholder: e.fields[k] || "Not set", onfocus: snapshot, oninput: (ev) => tweak(k, ev.target.value) })))),
    h("p.tiny.faint", { style: { margin: 0 } }, "Type over a line to change it for this session only.")]
      : h("p.small.faint", { style: { margin: 0 } }, e.kind === "shop"
        ? [e.owner_title ? `Run by ${e.owner_title}. ` : "", `${e.stock.length} thing${e.stock.length === 1 ? "" : "s"} for sale.`]
        : [...Object.values(e.fields).filter(Boolean), e.notes.split("\n")[0]].filter(Boolean).join(" · ")));
  }

  // ---- Foundry cues: lines picked from what the GM's Foundry world has ----------------------

  let inv = null;
  async function loadInv() {
    inv = await api.foundry_inventory().catch(() => ({ connected: false }));
    if (root.querySelector(".be-cue")) draw();
  }
  function cueBlock(el, b, del) {
    if (!inv) { inv = { connected: false }; loadInv(); }
    // steps live on the block while it's open, so one you haven't picked a target for yet isn't dropped
    const acts = b.steps || (b.steps = parseCue(b.body));
    const write = (redraw) => { b.body = dumpCue(acts); if (redraw) draw(); changed(); };
    const row = (a) => {
      if (a.raw) return h("div.be-cue-row", h("code.grow.small", a.raw), btn("", { icon: "x", size: "sm", kind: "ghost", title: "Remove this line", onclick: () => { snapshot(); acts.splice(acts.indexOf(a), 1); write(true); } }));
      const kind = h("select.select.sm", { "aria-label": "What to do", onchange: () => { snapshot(); Object.assign(a, kind.value === "stopall" ? { do: "stopall" } : { do: kind.value, name: "", id: "" }); write(true); } },
        [...Object.entries(CUE_VERBS).map(([k, [label]]) => [k, label]), ["stopall", "Stop all sound"]].map(([k, label]) => h("option", { value: k, selected: k === a.do }, label)));
      let pick = null, note = null;
      if (a.do !== "stopall") {
        const found = inv.connected ? resolve(inv, a) : null;
        // renamed in Foundry: the cue follows the id and takes the new name
        if (found && (found.name !== a.name || found.id !== a.id)) { a.name = found.name; a.id = found.id; b.body = dumpCue(acts); }
        const all = inv.connected ? choices(inv, a.do) : [];
        pick = h("select.select.sm.grow", { "aria-label": "Which one", disabled: !inv.connected, onchange: () => { snapshot(); const t = all.find((x) => x.id === pick.value); Object.assign(a, { name: t.name, id: t.id }); write(true); } },
          found ? null : h("option", { value: "", selected: true, disabled: true }, a.name || "Pick one…"),
          all.map((x) => h("option", { value: x.id, selected: found?.id === x.id }, x.playlist ? `Track: ${x.name}` : x.name)));
        if (inv.connected && a.name && !found) note = h("span.tiny.be-missing", `Can't find: ${a.name}. Pick a replacement.`);
      }
      return h("div.be-cue-row", kind, pick,
        a.do === "place" ? h("input.input.sm.be-count", { type: "number", min: 1, value: a.count || 1, title: "How many", "aria-label": "How many", onfocus: snapshot, oninput: (e) => { a.count = Math.max(1, Math.floor(Number(e.target.value) || 1)); write(false); } }) : null,
        btn("", { icon: "x", size: "sm", kind: "ghost", title: "Remove this step", onclick: () => { snapshot(); acts.splice(acts.indexOf(a), 1); write(true); } }), note);
    };
    el.classList.toggle("off", !inv.connected);
    add(el, h("div.be-head", h("span.be-kind", icon("play"), "Foundry cue"),
      h("input.be-label", { value: b.arg, placeholder: KINDS.cue[3], "aria-label": "What the button says", onfocus: snapshot, oninput: (e) => { b.arg = e.target.value; changed(); } }), del),
    acts.map(row),
    h("div.row", btn("Add a step", { icon: "plus", size: "sm", kind: "ghost", onclick: () => { snapshot(); acts.push({ do: acts.some((x) => x.do === "scene") ? "play" : "scene", name: "", id: "" }); draw(); } }),
      inv.connected ? null : h("span.tiny.faint", "Foundry isn't connected, so there's nothing to pick from yet. Steps you already set are kept.")));
  }

  // ---- one block ----------------------------------------------------------------------------

  function remove(b, arr, quiet = false) {
    const i = arr.indexOf(b);
    mutate(() => { arr.splice(i, 1); focusOn = arr[i - 1] || null; });
    if (!quiet) undoToast("Block deleted");
  }

  function area(b, arr, hint) {
    const ta = h("textarea.be-area", { value: b.body, placeholder: hint, rows: 1, spellcheck: true, "aria-label": (KINDS[b.type] || [b.type])[0] });
    const grow = () => { if (!autoGrows) { ta.style.height = "auto"; ta.style.height = ta.scrollHeight + "px"; } };
    ta.addEventListener("focus", snapshot);
    ta.addEventListener("input", () => { b.body = ta.value; grow(); changed(); onType?.(ta); });
    ta.addEventListener("keydown", (e) => {
      if (onKey?.(e, ta)) return;
      const mark = (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && { b: "**", i: "*" }[e.key.toLowerCase()];
      if (mark) {
        e.preventDefault();
        const [from, to] = [ta.selectionStart, ta.selectionEnd], v = ta.value, n = mark.length;
        // how many stars sit right around the selection: bold is two, italic is one, both is three
        const around = Math.min(v.slice(0, from).match(/\**$/)[0].length, v.slice(to).match(/^\**/)[0].length);
        const on = n === 2 ? around >= 2 : around % 2 === 1;      // pressing it again takes the mark off
        if (on) {
          ta.setRangeText(v.slice(from, to), from - n, to + n);
          ta.setSelectionRange(from - n, to - n);
        } else {
          ta.setRangeText(mark + v.slice(from, to) + mark, from, to);
          ta.setSelectionRange(from + n, to + n);
        }
        ta.dispatchEvent(new Event("input"));
        return;
      }
      if (page && (e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "g") {
        e.preventDefault();
        gmOnly(b, arr, ta);
      } else if (e.key === "Tab" && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        ta.setRangeText("  ", ta.selectionStart, ta.selectionEnd, "end");
        ta.dispatchEvent(new Event("input"));
      } else if (b.type === "text" && ta.value === "" && e.key === "/") {
        e.preventDefault();
        openMenu(ta, (made) => mutate(() => { arr[arr.indexOf(b)] = made; focusOn = made; }));
      } else if (b.type === "text" && ta.value === "" && e.key === "Backspace") {
        e.preventDefault();
        remove(b, arr, true);
      }
    });
    requestAnimationFrame(grow);
    return ta;
  }

  /** Make a block GM-only, or just the words selected in it; on a GM-only block, hand it back to the players. */
  function gmOnly(b, arr, ta) {
    const i = arr.indexOf(b);
    const picked = ta && b.type === "text" && ta.selectionEnd > ta.selectionStart;
    const secret = (body) => ({ type: "gm", arg: "", body: body.trim() });
    const text = (body) => (body.trim() ? [{ type: "text", arg: "", body: body.trim() }] : []);
    const made = b.type === "gm" ? parseBlocks(b.body)
      : picked ? [...text(ta.value.slice(0, ta.selectionStart)), secret(ta.value.slice(ta.selectionStart, ta.selectionEnd)), ...text(ta.value.slice(ta.selectionEnd))]
        : [secret(dumpBlocks([b]))];
    mutate(() => { arr.splice(i, 1, ...made); focusOn = made.find((x) => x.type === "gm") || made[0]; });
  }

  function blockEl(b, arr, nested, glance) {
    const known = KINDS[b.type];
    const [name, ic, hint, argHint] = known || [b.type, "box", "", "Options"];
    // the handle drags; a click on it opens what else you can do with the block
    const grip = h("button.be-grip", { type: "button", title: "Drag to move, click for more. Alt+Up and Alt+Down move it too.", "aria-label": `${name}: move, or click for more`, "aria-haspopup": "menu",
      onclick: () => actions(grip, [
        nested || b.type === "columns" ? null : ["Put something beside it", "columns",
          () => mutate(() => { arr[arr.indexOf(b)] = { type: "columns", cols: [{ title: "", blocks: [b] }, { title: "", blocks: [] }] }; })],
        page ? [b.type === "gm" ? "Let players see it" : "Make it GM only", "lock", () => gmOnly(b, arr, null)] : null,
        ["Duplicate", "dup", () => mutate(() => { const { steps, ...rest } = b; arr.splice(arr.indexOf(b) + 1, 0, focusOn = structuredClone(rest)); })],
        ["Delete", "trash", () => remove(b, arr)]]) }, icon("move"));
    const del = btn("", { icon: "x", size: "sm", kind: "ghost", title: "Delete this block", onclick: () => remove(b, arr) });
    del.classList.add("be-del");
    const el = h(`div.be-block.be-${known ? b.type : "other"}`, grip);
    el._block = b;
    el.addEventListener("keydown", (e) => {
      if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown") || e.target.closest(".be-block") !== el) return;
      const i = arr.indexOf(b), to = i + (e.key === "ArrowUp" ? -1 : 1);
      if (to < 0 || to >= arr.length) return;
      e.preventDefault();
      mutate(() => { arr.splice(i, 1); arr.splice(to, 0, b); focusOn = b; });
    });
    const link = linkOf(b);
    if (link) {
      el.classList.add("be-link");
      add(el, h("span.be-chip", { title: "Drag onto another block to put it in that block's text" }, icon((LINKS.find((l) => l[2] === link[1]) || LINKS[0])[1]), h("span", link[2])), del);
    } else if (glance && glanceRows(b)) glanceBlock(el, b, del);
    else if (b.type === "text") add(el, area(b, arr, hint), del);
    else if (b.type === "image") {
      add(el, h("div.be-head", h("span.be-kind", icon(ic), name), h("div.spacer"), del),
        h("img.be-img", { src: imageUrl(b.src), alt: b.alt }),
        h("input.input.sm", { value: b.alt, placeholder: "Caption (optional)", "aria-label": "Caption", onfocus: snapshot, oninput: (e) => { b.alt = e.target.value; changed(); } }));
    } else if (b.type === "cue") {
      el.classList.add("be-cue");
      cueBlock(el, b, del);
    } else if (b.type === "vault") {
      el.classList.add("be-vault");
      vaultBlock(el, b, del);
    } else if (b.type === "columns") {
      add(el, h("div.be-head", h("span.be-kind", icon(ic), name), h("div.spacer"),
        btn("Add a column", { icon: "plus", size: "sm", kind: "ghost", onclick: () => mutate(() => b.cols.push({ title: "", blocks: [] })) }), del),
      h("div.be-cols", b.cols.map((c) => h("div.be-col",
        h("div.be-head",
          h("input.be-label", { value: c.title, placeholder: "Column title (optional)", "aria-label": "Column title", onfocus: snapshot, oninput: (e) => { c.title = e.target.value; changed(); } }),
          b.cols.length > 1 ? btn("", { icon: "x", size: "sm", kind: "ghost", title: "Remove this column", onclick: () => {
            mutate(() => {
              b.cols.splice(b.cols.indexOf(c), 1);
              if (b.cols.length === 1) arr.splice(arr.indexOf(b), 1, ...b.cols[0].blocks);     // one column left is no columns at all
            });
            if (c.blocks.length) undoToast("Column removed");
          } }) : null),
        listEl(c.blocks, true), addButton(c.blocks)))));
    } else {
      add(el, h("div.be-head", h("span.be-kind", icon(ic), name),
        argHint || b.arg ? h("input.be-label", { value: b.arg, placeholder: argHint || "", "aria-label": argHint || "Options", onfocus: snapshot, oninput: (e) => { b.arg = e.target.value; changed(); } }) : h("div.spacer"),
        del), area(b, arr, hint));
    }
    if (b === focusOn) requestAnimationFrame(() => (el.querySelector(".be-area, .be-label, input") || grip).focus());
    return el;
  }

  function listEl(arr, nested = false, glance = false) {
    const el = h("div.be-list", arr.map((b) => blockEl(b, arr, nested, glance)));
    el._arr = arr;
    return el;
  }

  // ---- scenes -------------------------------------------------------------------------------

  function sceneEl(s) {
    const el = h("section.be-scene");
    el._scene = s;
    if (s.title == null) {
      add(el, page ? null : h("div.be-scene-head", h("span.be-kind", "Before the first scene")), listEl(s.blocks), addButton(s.blocks));
      return el;
    }
    const kind = sceneKind(s.attrs), shut = onlyScene == null && folded.has(s.title);
    if (kind === "always") el.classList.add("always");
    const title = h("input.be-title", { value: s.title, placeholder: "Scene title", "aria-label": "Scene title", onfocus: snapshot, oninput: () => {
      if (folded.delete(s.title)) { folded.add(title.value); store.set(foldKey, [...folded]); }     // a folded scene stays folded under its new name
      s.title = title.value; changed();
    } });
    const pick = h("select.select.sm.be-scene-kind", { "aria-label": "Kind of scene", onchange: () => mutate(() => {
      s.attrs = SCENE_KINDS.find(([k]) => k === pick.value)[2];
      // an at-a-glance scene with nothing in it starts with one line of its timed list
      if (pick.value === "glance" && !s.blocks.length) s.blocks.push({ type: "text", arg: "", body: "- Opening scene | 15 min" });
    }) },
      SCENE_KINDS.map(([k, label]) => h("option", { value: k, selected: k === kind }, label)),
      kind === "custom" ? h("option", { value: "custom", selected: true, disabled: true }, "Custom") : null);
    add(el, h("div.be-scene-head",
      onlyScene == null ? h("button.be-grip.be-scene-grip", { type: "button", title: "Drag to move the scene, click for more", "aria-label": `${s.title}: move, or click for more`, "aria-haspopup": "menu",
        onclick: (e) => actions(e.currentTarget, [
          ["Duplicate scene", "dup", () => mutate(() => { doc.scenes.splice(doc.scenes.indexOf(s) + 1, 0, focusOn = parsePlan(dumpPlan({ front: "", hasFront: false, scenes: [{ ...s, title: `${s.title} (copy)` }] })).scenes[0]); })],
          ["Delete scene", "trash", () => { mutate(() => doc.scenes.splice(doc.scenes.indexOf(s), 1)); undoToast("Scene deleted"); }]]) }, icon("move")) : null,
      onlyScene == null ? h("button.be-fold", { type: "button", "aria-expanded": !shut, title: shut ? "Show this scene's blocks" : "Fold this scene away", onclick: () => {
        if (!folded.delete(s.title)) folded.add(s.title);
        store.set(foldKey, [...folded]);
        draw();
      } }, icon(shut ? "right" : "down")) : null,
      title, pick,
      onlyScene == null ? btn("", { icon: "trash", size: "sm", kind: "ghost", title: "Delete this scene", onclick: () => { mutate(() => doc.scenes.splice(doc.scenes.indexOf(s), 1)); undoToast("Scene deleted"); } }) : null),
    kind === "always" && !shut ? h("p.tiny.faint", { style: { margin: 0 } }, "Stays on screen in live mode, whatever scene is open.") : null,
    shut ? h("p.small.faint", { style: { margin: 0 } }, s.blocks.length === 1 ? "1 block" : `${s.blocks.length} blocks`) : [listEl(s.blocks, false, kind === "glance"), addButton(s.blocks)]);
    if (s === focusOn) requestAnimationFrame(() => { title.focus(); title.select(); });
    return el;
  }

  function details() {
    const field = (key, label, ph) => h("div.field", h("label", label), h("input.input.sm", { value: frontGet(doc.front, key), placeholder: ph, onfocus: snapshot,
      oninput: (e) => { doc.front = frontSet(doc.front, key, e.target.value); doc.hasFront = true; changed(); } }));
    return h("div.be-details", field("title", "Session title", ""), field("eyebrow", "Line above the title", "The campaign, or the arc"),
      field("lede", "One line on what this session is about", ""));
  }

  // ---- drawing and dragging -----------------------------------------------------------------

  // ---- dropping a link chip into another block: the middle of a block takes it in, the edges still reorder ----
  let into = null;
  const hover = (e) => {
    const over = document.elementsFromPoint(e.clientX, e.clientY).find((x) => x.classList?.contains("be-area") && !x.closest(".be-ghost, .sortable-fallback, .sortable-drag"));
    const r = over?.getBoundingClientRect();
    const hit = r && e.clientY > r.top + Math.min(12, r.height * 0.2) && e.clientY < r.bottom - Math.min(12, r.height * 0.2) ? over.closest(".be-block") : null;
    if (hit === into) return;
    into?.classList.remove("be-into");
    into = hit;
    into?.classList.add("be-into");
  };
  function dragStart(evt) {
    snapshot();
    if (!linkOf(evt.item._block || {})) return;
    for (const s of sortables) s.option("invertSwap", true);
    document.addEventListener("pointermove", hover);
  }
  function sync(evt) {
    document.removeEventListener("pointermove", hover);
    for (const s of sortables) s.option("invertSwap", false);
    for (const l of new Set([evt.from, evt.to])) l._arr.splice(0, l._arr.length, ...[...l.children].map((c) => c._block).filter(Boolean));
    const target = into?._block, moved = evt.item._block;
    into?.classList.remove("be-into");
    into = null;
    if (target && target !== moved && typeof target.body === "string") {
      evt.to._arr.splice(evt.to._arr.indexOf(moved), 1);
      target.body = `${target.body.replace(/\s+$/, "")}${target.body.trim() ? " " : ""}${moved.body.trim()}`;
      draw();
    }
    changed();
  }

  function draw() {
    closeMenu();
    const y = root.scrollTop;
    for (const s of sortables) s.destroy();
    const scenes = h("div.be-scenes", shownScenes().map(sceneEl));
    const hasAlways = doc.scenes.some((s) => sceneKind(s.attrs) === "always");
    const whole = onlyScene == null && !page;
    clear(root, vault ? shelf : null, whole ? details() : null, scenes,
      whole ? h("div.row", btn("Add a scene", { icon: "plus", size: "sm", onclick: () => mutate(() => { doc.scenes.push(focusOn = { title: "New Scene", attrs: "", blocks: [] }); }) }),
        hasAlways ? null : btn("Add an Always up column", { icon: "columns", size: "sm", kind: "ghost", title: "A column that stays on screen in live mode, whatever scene is open",
          onclick: () => mutate(() => { const note = { type: "note", arg: "", body: "" }; doc.scenes.push({ title: "Always up", attrs: "always", blocks: [note] }); focusOn = note; }) })) : null);
    const common = { ...dragging, onStart: dragStart };
    sortables = [...root.querySelectorAll(".be-list")].map((l) => new Sortable(l, { ...common, draggable: ".be-block", handle: ".be-grip", onEnd: sync,
      // only blocks go in a block list (never a whole scene), and columns don't go inside columns
      group: { name: "blocks", put: (to, from, dragged) => !!dragged._block && !(dragged._block.type === "columns" && to.el.closest(".be-col")) } }));
    if (whole) sortables.push(new Sortable(scenes, { ...common, draggable: ".be-scene", handle: ".be-scene-grip",
      onEnd: () => {
        doc.scenes = [...scenes.children].map((c) => c._scene);
        // words written before the first heading can only come first
        doc.scenes.sort((a, b) => (b.title == null) - (a.title == null));
        draw();
        changed();
      } }));
    focusOn = null;
    root.scrollTop = y;
  }

  root.addEventListener("focusin", (e) => {
    const blockEl = e.target.closest(".be-block"), l = blockEl?.parentElement;
    if (l?._arr) lastArr = l._arr;
    if (e.target.classList.contains("be-area")) lastArea = { el: e.target, block: blockEl._block };
  });
  root.addEventListener("dragover", (e) => { if (addImage && [...e.dataTransfer.types].includes("Files")) e.preventDefault(); });
  root.addEventListener("drop", async (e) => {
    if (!addImage) return;
    const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith("image/"));
    if (!files.length) return;
    e.preventDefault();
    const arr = e.target.closest(".be-col, .be-scene")?.querySelector(":scope > .be-list")?._arr || target();
    const made = (await Promise.all(files.map(imageBlock))).filter(Boolean);
    if (made.length) mutate(() => arr.push(...made));
  });
  const undoKey = (e) => {
    if (!root.isConnected || root.hidden || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "z" || e.shiftKey || e.target.closest?.("input, textarea, select")) return;
    e.preventDefault();
    undo();
  };
  document.addEventListener("keydown", undoKey);

  draw();
  if (vault) {
    drawShelf();
    loadVault();
    // a chip dragged off the shelf leaves a copy behind and becomes a block where it lands
    shelfSortable = new Sortable(shelfList, { ...dragging, sort: false, draggable: ".be-chip", group: { name: "blocks", pull: "clone", put: false }, onStart: snapshot,
      onEnd: (evt) => {
        if (evt.to === evt.from) return;
        sync({ from: evt.to, to: evt.to, item: evt.item });
        carryOver(evt.item._block);
        draw();
        drawShelf();
      } });
  }
  return {
    el: root,
    getText: () => dumpPlan(doc),
    setText(t) { doc = parse(t); undoStack.length = 0; draw(); },
    /** Add Markdown from outside (a suggested scene, a loose thread): scenes go to the end, blocks to where the cursor last was. */
    insertMarkdown(md) {
      const part = parsePlan(md);
      mutate(() => {
        for (const s of part.scenes) {
          if (s.title != null) doc.scenes.push(focusOn = s);
          else target().push(...s.blocks);
        }
      });
    },
    destroy() { closeMenu(); document.removeEventListener("keydown", undoKey); for (const s of sortables) s.destroy(); shelfSortable?.destroy(); },
  };
}
