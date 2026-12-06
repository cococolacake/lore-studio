// Lore vault: page tree + search + tags in the side panel; a page reader and editor in the main area.
import { aiOff } from "../ai.js";
import { api } from "../api.js";
import { h, btn, card, chip, clear, empty, toast, toastError, promptBox, confirmBox, modal, store } from "../dom.js";
import { icon } from "../icons.js";
import { chooseImage, mapPreview } from "./maps.js";
import { clocksCard } from "./clocks.js";
import { boardsCard } from "./boards.js";
import { seg } from "../components.js";
import { render } from "../markdown.js";
import { REL, relInfo } from "../relations.js";
import { vaultForm, VAULT_KINDS, VAULT_FIELDS } from "../vault.js";
import { blockEditor } from "../blockeditor.js";
import { isRecipePage, pageTiers, recipeCards, recipeForm, recipeMarkdown, sendRecipes } from "../fabricate.js";

export default {
  id: "lore", label: "Lore", icon: "book",

  async mount(ctx, params, root) {
    const [tree, tags, sugg] = await Promise.all([api.lore_tree(), api.tags(), api.tag_suggestions().catch(() => ({}))]);
    drawSide(ctx, params, tree, tags, sugg);
    if (params.review === "tags" && !aiOff()) return tagReview(ctx, root, sugg);
    if (params.q) return results(ctx, root, params.q);
    return pageView(ctx, root, params.id || "index", params);
  },
};

// ---- side panel -------------------------------------------------------------

function drawSide(ctx, params, tree, tags, sugg = {}) {
  const open = new Set(store.get("loreOpen", []));
  const current = params.id || (params.q ? null : "index");
  // keep the path to the current page open
  if (current) {
    const parts = current.split("/");
    for (let i = 1; i < parts.length; i++) open.add(parts.slice(0, i).join("/") + "/index");
  }
  const toggle = (id) => { open.has(id) ? open.delete(id) : open.add(id); store.set("loreOpen", [...open]); };

  const search = h("input.input", { placeholder: "Search, or #tag", value: params.q || "",
    onkeydown: (e) => { if (e.key === "Enter") { const q = e.target.value.trim(); if (q) ctx.go("lore", { q }); } } });

  const node = (n, depth) => {
    const hasKids = n.children.length > 0;
    const isOpen = open.has(n.id);
    const kids = h("div.tree-kids", { class: isOpen ? "" : "hidden" }, hasKids ? n.children.map((c) => node(c, depth + 1)) : null);
    const caret = hasKids ? h("span.caret", { onclick: (e) => { e.stopPropagation(); toggle(n.id); kids.classList.toggle("hidden"); caret.classList.toggle("open"); }, class: isOpen ? "open" : "" }, icon("right")) : h("span.caret.none");
    const row = h("button.tree-row", { class: n.id === current ? "active" : "", style: { paddingLeft: 8 + depth * 16 + "px" },
      onclick: () => n.id ? ctx.go("lore", { id: n.id }) : null },
      caret, h("span.tree-title", n.title), n.gm ? icon("lock") : null);
    return h("div.tree-node", row, kids);
  };

  ctx.side(
    h("h2", "Lore"),
    h("div.search.side-search", icon("search"), search),
    h("div.row.side-actions",
      btn("New page", { icon: "plus", size: "sm", onclick: () => newPage(ctx, null) }),
      aiOff() ? null : btn("", { icon: "sparkle", size: "sm", title: "Suggest tags with AI", onclick: () => suggestTags(ctx, params.id && !params.q ? params.id : null) }),
      btn("", { icon: "globe", size: "sm", title: "Player lore book", onclick: () => ctx.go("settings", { section: "playersite" }) })),
    Object.keys(sugg).length && !aiOff() ? h("button.side-item.sugg-item", { class: params.review === "tags" ? "active" : "", onclick: () => ctx.go("lore", { review: "tags" }) },
      icon("sparkle"), h("span.grow", "Tag suggestions"), h("span.count", Object.values(sugg).reduce((n, x) => n + x.add.length, 0))) : null,
    tree.home ? h("button.tree-row.home", { class: current === "index" ? "active" : "", onclick: () => ctx.go("lore", { id: "index" }) }, h("span.caret.none"), icon("home"), h("span.tree-title", tree.home.title)) : null,
    h("div.tree", tree.children.map((n) => node(n, 0))),
    tags.length ? [h("div.group-label", "Tags"), h("div.side-tags", tags.map((t) =>
      h("button.tag.click", { class: params.q === "#" + t.tag ? "on" : "", onclick: () => ctx.go("lore", { q: "#" + t.tag }) }, "#" + t.tag, h("b", t.count))))] : null);
}

// ---- search -----------------------------------------------------------------

async function results(ctx, root, q) {
  const hits = await api.search(q);
  const isTag = q.trim().startsWith("#") && !q.trim().includes(" ");
  root.append(ctx.header({ title: isTag ? q.trim() : `“${q}”`, subtitle: `${hits.length} result${hits.length === 1 ? "" : "s"}`, icon: isTag ? "hash" : "search" }));
  if (!hits.length) return root.append(card(null, empty("search", "Nothing found", "Try a shorter word, a name, or a #tag.")));
  root.append(card(null, h("div.list", hits.map((r) =>
    h("button.list-row.click", { onclick: () => r.kind === "session" ? ctx.go("sessions", { id: r.id }) : ctx.go("lore", { id: r.id }) },
      h("div.ic", icon(r.kind === "session" ? "scroll" : "book")),
      h("div.main-col", h("div.title", r.title), r.snippet ? h("div.meta.snippet", r.snippet) : null),
      r.tags?.length ? h("div.row.nowrap", r.tags.slice(0, 3).map((t) => h("span.tag.small", "#" + t))) : null)))));
}

// ---- page view --------------------------------------------------------------

async function pageView(ctx, root, id, params) {
  let page;
  try { page = await api.lore_page(id); } catch (e) {
    root.append(card(null, empty("book", "Page not found", e.message, btn("Back to the landing page", { onclick: () => ctx.go("lore", { id: "index" }) }))));
    return;
  }
  if (params.edit) return editor(ctx, root, page);
  const playerView = !!store.get("playerView", false);
  const names = ctx.boot.settings.auto_link !== false ? await ctx.linkNames() : [];
  const meta = page.meta;
  const tags = asList(meta.tags);
  const aliases = asList(meta.aliases);
  const recipes = isRecipePage(meta);

  const head = h("header.page-head", { class: meta.banner ? "with-banner" : "" },
    meta.banner ? bannerEl(ctx, id, meta) : null,
    h("div.page-head-body",
      h("div.crumbs", h("button.linkish", { onclick: () => ctx.go("lore", { id: "index" }) }, "Lore"),
        page.crumbs.map((c) => [h("span.faint", "/"), h("button.linkish", { onclick: () => ctx.go("lore", { id: c.id }) }, c.title)])),
      h("div.row.nowrap", { style: { alignItems: "flex-start" } },
        h("h1.page-title", meta.title),
        h("div.spacer"),
        h("div.row.nowrap.page-actions",
          btn("", { icon: "eye", kind: playerView ? "primary" : "", title: playerView ? "Showing what players see. Click for the GM view." : "Preview what players see",
            onclick: () => { store.set("playerView", !playerView); ctx.go("lore", { id }); } }),
          btn("Edit", { icon: "edit", onclick: () => ctx.go("lore", { id, edit: true }) }),
          btn("", { icon: "graph", title: "Show on graph", onclick: () => ctx.go("graph", { focus: id }) }),
          meta.banner ? null : btn("", { icon: "image", title: "Add a header image", onclick: () => bannerDialog(ctx, id, meta) }),
          btn("", { icon: "map", title: meta.scene ? `Show the players this place in Foundry (scene “${meta.scene}”)` : "Show the players this place in Foundry",
            onclick: () => showScenery(ctx, id, meta) }),
          btn("", { icon: "dice", title: meta.visibility === "gm" ? "Send to Foundry as a GM-only journal" : "Send to Foundry as a player journal",
            onclick: () => sendToFoundry(() => api.foundry_send_page(id, meta.visibility !== "gm"), "Page") }),
          recipes && !playerView ? btn("Send to Fabricate", { icon: "box", onclick: () => sendRecipes(ctx, id, meta) }) : null,
          btn("", { icon: "plus", title: "Add a subpage", onclick: () => newPage(ctx, id) }))),
      h("div.row.page-chips",
        meta.visibility === "gm" ? chip("GM only", "warn", "lock") : null,
        meta.scene && !playerView ? h("button.tag.click", { title: "Linked Foundry scene. Click to unlink.",
          onclick: async () => {
            if (!(await confirmBox("Unlink the scene?", `The map button will stop showing “${meta.scene}”.`, "Unlink"))) return;
            try { await api.set_page_scene(id, null); ctx.go("lore", { id }); } catch (e) { toastError(e); }
          } }, icon("map"), " ", meta.scene) : null,
        tags.map((t) => h("button.tag.click", { onclick: () => ctx.go("lore", { q: "#" + t }) }, "#" + t)),
        playerView ? null : suggestedChips(ctx, id, params.sugg),
        aliases.length ? h("span.small.faint", "Also called " + aliases.join(", ")) : null)));

  const article = render(recipes ? recipeMarkdown(page.body) : page.body, { autoLink: true, linkNames: names, selfId: id, playerView });
  if (recipes) recipeCards(article);
  if (!page.body.trim()) {
    // an empty page that has its own map (a region's page, say) shows the map instead of "This page is empty"
    const own = (await api.maps().catch(() => [])).filter((m) => m.page === id);
    if (own.length) {
      for (const m of own) article.append(await mapPreview(ctx, m.id, { playerView }).catch(() => h("span")));
      article.append(h("p.small.faint", { style: { margin: "var(--s3) 0 0" } }, "No text yet. ",
        h("button.linkish", { onclick: () => ctx.go("lore", { id, edit: true }) }, "Write something"), "."));
    } else article.append(empty("feather", "This page is empty", "Click Edit to start writing.", btn("Edit", { icon: "edit", kind: "primary", onclick: () => ctx.go("lore", { id, edit: true }) })));
  }
  await fillEmbeds(ctx, article, page);

  const back = page.backlinks;
  const linked = card({ title: "Mentioned in" },
    back.pages.length || back.sessions.length ? h("div.stack.sm",
      back.pages.length ? h("div.link-list", back.pages.map((p) => h("button.linkrow", { onclick: () => ctx.go("lore", { id: p.id }) }, icon("book"), h("span", p.title)))) : null,
      back.sessions.length ? h("div.link-list", back.sessions.map((s) => h("button.linkrow", { onclick: () => ctx.go("sessions", { id: s.id }) }, icon("scroll"), h("span", `${s.number}. ${s.title}`)))) : null)
      : h("p.small.faint", { style: { margin: 0 } }, "Nothing links here yet."));
  const relCard = relationsCard(ctx, id, page.relations || { out: [], in: [] }, playerView);
  const inVault = id.startsWith("GM Vault/");
  const vaultCard = playerView || !inVault ? null : await vaultPanel(ctx, id, meta);
  // the GM's side of this page: a tab beside the page itself
  const vaultList = playerView || inVault ? [] : await api.vault_for(id).catch(() => []);
  const onVault = !playerView && !inVault && params.tab === "vault";
  const tabs = playerView || inVault ? null : seg([["page", "Page", "book"], ["vault", vaultList.length ? `GM vault (${vaultList.length})` : "GM vault", "lock"]],
    onVault ? "vault" : "page", (v) => ctx.go("lore", v === "vault" ? { id, tab: "vault" } : { id }));
  // in the header with the page's other buttons, so the page starts level with the cards beside it
  if (tabs) head.querySelector(".page-actions").prepend(tabs);
  const onMaps = await api.pins_for_page(id).catch(() => []);
  const mapCard = onMaps.length ? card({ title: "On the map" }, h("div.link-list", onMaps.filter((x) => !(playerView && x.gm)).map((x) =>
    h("button.linkrow", { onclick: () => ctx.go("maps", { id: x.map, pin: x.pin || undefined }) }, icon("map"), h("span", x.pin ? x.name : `${x.name} (this page's map)`))))) : null;
  const clockBox = clocksCard(api.clocks_for_page(id), { playerView });
  const boardBox = playerView ? null : boardsCard(ctx, api.boards_for(id, null), { page: id, name: meta.title });
  const kids = page.children.length ? card({ title: "Subpages" }, h("div.link-list", page.children.map((c) =>
    h("button.linkrow", { onclick: () => ctx.go("lore", { id: c.id }) }, icon("book"), h("span", c.title))))) : null;
  const details = card({ title: "Page" }, h("div.stack.sm",
    h("div.small.faint.mono.break", page.path),
    h("div.row",
      btn("Show in folder", { icon: "folder", size: "sm", kind: "ghost", onclick: () => api.open_folder(page.path).catch(toastError) }),
      id !== "index" ? btn("Delete", { icon: "trash", size: "sm", kind: "ghost danger", onclick: async () => {
        if (!await confirmBox(`Delete “${meta.title}”?`, page.children.length ? "Its subpages go with it. You can recover them from the campaign's .trash folder." : "You can recover it from the campaign's .trash folder.", "Delete", true)) return;
        try { await api.delete_page(id); ctx.links = null; ctx.go("lore", { id: page.crumbs.length ? page.crumbs[page.crumbs.length - 1].id : "index" }); } catch (e) { toastError(e); }
      } }) : null)));

  root.append(head, h("div.lore-grid", h("div.stack.sm", onVault ? vaultTab(ctx, id, meta, vaultList, names)
    : h("article.card.article", playerView ? h("div.notice.small", icon("eye"), h("div", "Player view: GM-only blocks are hidden.")) : null, article)),
    h("aside.stack", vaultCard, mapCard, clockBox, relCard, linked, kids, boardBox, details)));
}

const vaultFacts = (e) => {
  const rows = VAULT_FIELDS[e.kind].filter(([k]) => e.fields[k]).map(([k, label]) => [h("dt", label), h("dd", { class: k === "secret" ? "secret" : "" }, k === "owner" ? e.owner_title : e.fields[k])]);
  return [rows.length ? h("dl.npc-fields", rows) : null,
    e.kind === "shop" && e.stock.length ? h("div.small.faint", e.stock.map((s) => `${s.name}${s.qty == null ? "" : ` (${s.qty})`}`).join(", ")) : null];
};

/** GM only, on a vault entry's own page: what it holds, its lore page, and the sessions that use it. */
async function vaultPanel(ctx, id, meta) {
  const e = meta.vault ? await api.vault_entry(id).catch(() => null) : null;
  if (!e) return null;
  const uses = await api.vault_uses(id).catch(() => []);
  return card({ title: `${VAULT_KINDS[e.kind][0]} in the vault`,
    actions: btn("", { icon: "edit", size: "sm", kind: "ghost", title: "Edit in the vault", onclick: async () => { if (await vaultForm(e)) { ctx.links = null; ctx.go("lore", { id }); } } }) },
  h("div.stack.sm", vaultFacts(e),
    e.about ? h("button.linkrow", { onclick: () => ctx.go("lore", { id: e.about, tab: "vault" }) }, icon("book"), h("span", `Lore page: ${e.about_title}`)) : null,
    uses.length ? h("div.link-list", uses.map((u) => h("button.linkrow", { onclick: () => ctx.go("sessions", { id: u.id, tab: "notes" }) }, icon("scroll"), h("span", `In the plan for ${u.label}`)))) : null));
}

/** The GM vault tab of a lore page: everything in the vault about this page, and buttons to add more. Players never see any of it. */
function vaultTab(ctx, id, meta, list, names) {
  const again = () => { ctx.links = null; ctx.go("lore", { id, tab: "vault" }); };
  const isPerson = asList(meta.tags).some((t) => ["npc", "character", "villain"].includes(String(t).toLowerCase()));
  const adds = (isPerson ? ["npc", "blank", "item", "shop", "place", "faction"] : ["blank", "place", "faction", "npc", "item", "shop"]).map((k, i) => btn(k === "blank" ? "Note" : VAULT_KINDS[k][0], { icon: "plus", size: "sm", kind: i ? "ghost" : "primary",
    onclick: async () => { if (await vaultForm({ kind: k, title: k === "item" || k === "shop" ? "" : meta.title, about: id, about_title: meta.title })) again(); } }));
  return h("div.stack.sm",
    list.map((e) => card({ title: h("span", e.title, h("span.chip.sm", { style: { marginLeft: "var(--s2)" } }, VAULT_KINDS[e.kind][0])),
      actions: h("div.row.nowrap", btn("Open", { size: "sm", kind: "ghost", onclick: () => ctx.go("lore", { id: e.id }) }),
        btn("Edit", { icon: "edit", size: "sm", onclick: async () => { if (await vaultForm(e)) again(); } })) },
    h("div.stack.sm", vaultFacts(e), e.notes ? h("div.article", render(e.notes, { autoLink: true, linkNames: names, selfId: e.id })) : null,
      Object.values(e.fields).some(Boolean) || e.notes || e.stock?.length ? null : h("p.small.faint", { style: { margin: 0 } }, "Nothing filled in yet.")))),
    card(null, h("div.stack.sm",
      h("p.small.muted", { style: { margin: 0 } }, list.length ? "Add something else about this page:" : `Nothing about ${meta.title} in your GM vault yet. Add your side of it: what they look and sound like, what they want, what they're hiding.`),
      h("div.row", adds),
      h("p.tiny.faint", { style: { margin: 0 } }, "Only you see the vault. Nothing here is written on the page or shown to players."))));
}

/** Who this page is tied to and how: its own relationships (editable here) and other pages' that point at it. */
function relationsCard(ctx, id, rels, playerView) {
  const hide = (r) => playerView && r.gm;
  const row = (r, incoming) => h("div.rel-row",
    h("span.rel-dot", { style: { background: relInfo(r.kind).color } }),
    h("span.small.faint.rel-kind", incoming ? relInfo(r.kind).in : relInfo(r.kind).out),
    r.id ? h("button.linkish.rel-name", { onclick: () => ctx.go("lore", { id: r.id }) }, r.title)
      : h("span.rel-name", { title: "No page has this name yet" }, r.title, h("span.tiny.faint", " (no page)")),
    !incoming && !playerView ? h("button.linkish.danger.rel-x", { title: "Remove", onclick: async () => {
      try { await api.set_relations(id, rels.out.filter((x) => x !== r).map((x) => ({ kind: x.kind, target: x.target }))); ctx.links = null; ctx.go("lore", { id }); } catch (e) { toastError(e); }
    } }, "✕") : null);
  const out = rels.out.filter((r) => !hide(r)), inc = rels.in.filter((r) => !hide(r));
  if (playerView && !out.length && !inc.length) return null;
  return card({ title: "Relationships", actions: playerView ? null : btn("", { icon: "plus", size: "sm", kind: "ghost", title: "Add a relationship", onclick: () => addRelation(ctx, id, rels) }) },
    out.length || inc.length ? h("div.stack.sm", out.map((r) => row(r, false)), inc.map((r) => row(r, true)))
      : h("p.small.faint", { style: { margin: 0 } }, "No relationships yet."));
}

async function addRelation(ctx, id, rels) {
  const titles = (await api.page_titles().catch(() => [])).filter((t) => (t.id ?? t) !== id);
  const kind = h("select.select", Object.entries(REL).map(([k, v]) => h("option", { value: k }, v.out)));
  const opts = titles.map((t) => typeof t === "string" ? t : t.title).sort((a, b) => a.localeCompare(b));
  const target = h("select.select", h("option", { value: "", disabled: true, selected: true }, "Pick a page"), opts.map((t) => h("option", { value: t }, t)));
  const ok = await modal("Add a relationship", h("div.stack",
    h("div.field", h("label", "This page is…"), kind),
    h("div.field", h("label", "…of / to"), target)),
  [{ label: "Cancel", kind: "ghost", value: false }, { label: "Add", kind: "primary", icon: "plus", value: true }]);
  if (!ok || !target.value) return;
  try {
    await api.set_relations(id, [...rels.out.map((x) => ({ kind: x.kind, target: x.target })), { kind: kind.value, target: target.value }]);
    ctx.go("lore", { id });
  } catch (e) { toastError(e); }
}

async function fillEmbeds(ctx, el, page) {
  for (const slot of el.querySelectorAll(".md-embed")) {
    if (slot.dataset.embed === "children") {
      slot.replaceWith(page.children.length ? h("div.embed-grid", page.children.map((c) =>
        h("button.embed-tile", { onclick: () => ctx.go("lore", { id: c.id }) }, icon("book"), h("span.clamp2", { title: c.title }, c.title)))) : h("span"));
    } else if (slot.dataset.embed === "sessions") {
      const list = await api.sessions();
      slot.replaceWith(h("div.link-list", list.map((s) => h("button.linkrow", { onclick: () => ctx.go("sessions", { id: s.id }) },
        icon("scroll"), h("span", `${s.number}. ${s.title}`)))));
    }
  }
}

async function newPage(ctx, parentId) {
  const title = await promptBox(parentId ? "New subpage" : "New page", "Page name", "");
  if (!title) return;
  try {
    const r = await api.new_page(parentId, title);
    ctx.links = null;
    ctx.go("lore", { id: r.id, edit: true });
  } catch (e) { toastError(e); }
}

const asList = (v) => (Array.isArray(v) ? v : v ? String(v).split(",") : []).map((x) => String(x).trim()).filter(Boolean);

// ---- editor -----------------------------------------------------------------

async function editor(ctx, root, page) {
  const meta = { ...page.meta };
  const title = h("input.input.title-input", { value: meta.title || "" });
  const tags = h("input.input", { value: asList(meta.tags).join(", "), placeholder: "character, westmarch" });
  const aliases = h("input.input", { value: asList(meta.aliases).join(", "), placeholder: "Other names people use" });
  let visibility = meta.visibility === "gm" ? "gm" : "players";
  let kind = isRecipePage(meta) ? "recipes" : "page";
  const ta = h("textarea.input.editor", { value: page.body, spellcheck: true });
  const preview = h("div.editor-preview");
  const titles = await api.page_titles();
  let dirty = false;

  const refresh = () => clear(preview, kind === "recipes" ? recipeCards(render(recipeMarkdown(ta.value), { selfId: page.id })) : render(ta.value, { selfId: page.id }));
  const kindHelp = h("div.help", "Start each recipe with ## and its name, then Makes:, Needs:, Tools: and Check: lines.");
  let t = null;
  ta.addEventListener("input", () => { dirty = true; clearTimeout(t); t = setTimeout(refresh, 250); suggest(ta); });
  refresh();

  // lore pages edit as blocks by default, with the Markdown a click away; either way the Markdown box holds the saved text
  const blocks = blockEditor({ text: page.body, page: true, addImage: (d) => api.add_lore_image(d), onType: (el) => suggest(el), onKey: (e) => popKey(e),
    onChange: (md) => { ta.value = md; dirty = true; clearTimeout(t); t = setTimeout(refresh, 250); } });
  blocks.el.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key === "s") { e.preventDefault(); save(); } });
  ctx.onLeave(() => blocks.destroy());
  // recipe pages edit in a form by default; the Markdown box stays the saved text, rewritten after each form edit
  let mode = kind === "recipes" ? "form" : store.get("loreView", "blocks");
  const formHost = h("div");
  const mdBox = h("div");
  const modeHost = h("div.field");
  let tiers = null;
  // a failed conversion stays in `pending`, so Save reports it instead of saving the text from before
  let pending = Promise.resolve();
  const showForm = async () => {
    const [state, names] = await Promise.all([api.recipe_form(ta.value), api.recipe_names().catch(() => [])]);
    tiers ??= pageTiers(meta);
    clear(formHost, recipeForm(state, { names, tiers, onChange: () => {
      dirty = true;
      const snapshot = structuredClone(state);
      pending = pending.catch(() => {}).then(() => api.recipe_markdown(snapshot)).then((md) => { ta.value = md; refresh(); });
      pending.catch(toastError);
    } }));
  };
  let drawn = 0;
  const layout = async () => {
    const turn = ++drawn;
    const form = kind === "recipes" && mode === "form";
    if (form) await showForm();
    if (turn !== drawn) return;      // Kind of page or Edit as changed while the form was loading
    const asBlocks = kind !== "recipes" && mode === "blocks";
    if (asBlocks && blocks.getText().trim() !== ta.value.trim()) blocks.setText(ta.value);
    formHost.style.display = form ? "" : "none";
    blocks.el.hidden = !asBlocks;
    mdBox.style.display = form || asBlocks ? "none" : "";
    kindHelp.hidden = !(kind === "recipes" && !form);
    clear(modeHost, h("label", "Edit as"), kind === "recipes"
      ? seg([["form", "Form", "list"], ["markdown", "Markdown", "file"]], mode, async (v) => { await pending.catch(() => {}); mode = v; layout(); })
      : seg([["blocks", "Blocks", "layers"], ["markdown", "Markdown", "file"]], mode, (v) => { store.set("loreView", mode = v); layout(); }));
  };

  const save = async () => {
    const out = { ...meta, title: title.value.trim() || meta.title, tags: asList(tags.value).map((x) => x.replace(/^#/, "").toLowerCase().replace(/\s+/g, "-")),
      aliases: asList(aliases.value), visibility: visibility === "gm" ? "gm" : "", type: kind === "recipes" ? "recipes" : isRecipePage(meta) ? "" : meta.type };
    try {
      await pending;
      await api.save_page(page.id, out, ta.value, page.mtime);
      dirty = false;
      ctx.links = null;
      toast("Saved", out.title, "good", "check", 1500);
      ctx.go("lore", { id: page.id });
    } catch (e) { toastError(e); }
  };
  const cancel = async () => {
    if (dirty && !await confirmBox("Discard your changes?", "You have edits that aren't saved.", "Discard", true)) return;
    ctx.go("lore", { id: page.id });
  };
  ta.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "s") { e.preventDefault(); save(); }
    popKey(e);
  });
  /** Keys for the [[ suggestions while they're showing. True when the key was theirs. */
  function popKey(e) {
    if (pop.classList.contains("hidden")) return false;
    const items = [...pop.querySelectorAll("button")];
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      items.forEach((b, i) => b.classList.toggle("on", i === sel));
    } else if ((e.key === "Enter" || e.key === "Tab") && items[sel]) {
      e.preventDefault();
      items[sel].dispatchEvent(new MouseEvent("mousedown", { cancelable: true }));
    } else if (e.key === "Escape") { e.stopPropagation(); pop.classList.add("hidden"); } else return false;
    return true;
  }
  window.addEventListener("beforeunload", (e) => { if (dirty) { e.preventDefault(); } });
  ctx.guard(() => dirty);

  // [[ autocomplete
  const pop = h("div.wl-pop.hidden");
  let sel = 0;
  function suggest(el) {
    const before = el.value.slice(0, el.selectionStart);
    const m = before.match(/\[\[([^\]\n|]*)$/);
    if (!m) return pop.classList.add("hidden");
    const q = m[1].toLowerCase();
    const hits = titles.filter((p) => p.title.toLowerCase().includes(q) || p.aliases.some((a) => a.toLowerCase().includes(q))).slice(0, 8);
    if (!hits.length) return pop.classList.add("hidden");
    sel = 0;
    clear(pop, hits.map((p, i) => h("button", { type: "button", class: i === 0 ? "on" : "", onmousedown: (e) => {
      e.preventDefault();
      const start = el.selectionStart - m[1].length;
      const after = el.value.slice(el.selectionStart).replace(/^[^\]\n]*\]\]/, "");
      el.value = el.value.slice(0, start) + p.title + "]]" + after;
      el.selectionStart = el.selectionEnd = start + p.title.length + 2;
      pop.classList.add("hidden");
      el.focus();
      el.dispatchEvent(new Event("input"));
    } }, icon("book"), p.title)));
    // under a block, the list sits below the box being typed in; the Markdown box keeps it in its corner
    const r = el === ta ? null : el.getBoundingClientRect();
    pop.classList.toggle("floating", !!r);
    Object.assign(pop.style, r ? { left: r.left + "px", top: Math.min(r.bottom + 4, window.innerHeight - 280) + "px" } : { left: "", top: "" });
    pop.classList.remove("hidden");
  }

  root.append(
    h("div.row.editor-bar",
      h("h2", { style: { margin: 0 } }, "Editing"), h("span.faint", page.meta.title), h("div.spacer"),
      btn("Cancel", { kind: "ghost", onclick: cancel }),
      btn("Save", { icon: "save", kind: "primary", onclick: save })),
    card(null, h("div.stack",
      h("div.grid.c2",
        h("div.field", h("label", "Title"), title),
        h("div.field", h("label", "Who can see it"), seg([["players", "Players", "eye"], ["gm", "GM only", "lock"]], visibility, (v) => { visibility = v; dirty = true; }))),
      h("div.grid.c2",
        h("div.field", h("label", "Tags"), tags, h("div.help", "Comma-separated. Search them with #tag.")),
        h("div.field", h("label", "Also known as"), aliases, h("div.help", "Aliases also count as mentions of this page."))),
      h("div.grid.c2",
        h("div.field", h("label", "Kind of page"),
          seg([["page", "Lore", "book"], ["recipes", "Crafting recipes", "box"]], kind, (v) => {
            kind = v; dirty = true; mode = v === "recipes" ? "form" : store.get("loreView", "blocks"); refresh(); layout();
          }), kindHelp), modeHost))),
    h("div.editor-split",
      h("div.editor-wrap", formHost, blocks.el, pop, clear(mdBox, ta,
        h("p.tiny.faint", { style: { margin: "var(--s2) 0 0" } }, "Markdown. [[Page name]] links a page · :::gm … ::: hides a block from players · {{children}} lists subpages · Ctrl+S saves."))),
      h("div.card.article.editor-preview-card", h("div.card-head", h("h2.card-title", "Preview")), preview)));
  formHost.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key === "s") { e.preventDefault(); save(); } });
  await layout();
  if (mode === "markdown") ta.focus();
  else if (mode === "blocks") blocks.el.querySelector(".be-area")?.focus();
}

// ---- scenery: show the players this place in Foundry ---------------------------------------

const normName = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** The Foundry scene for a page: the one it's linked to, else one named like the page (scenery scenes first). */
export function sceneForPage(scenes, meta) {
  const linked = normName(meta.scene);
  if (linked) return scenes.find((sc) => normName(sc.name) === linked) || null;
  const names = [meta.title, ...asList(meta.aliases)].map(normName).filter(Boolean);
  const ordered = [...scenes.filter((sc) => sc.scenery), ...scenes.filter((sc) => !sc.scenery)];
  for (const n of names) {
    const hit = ordered.find((sc) => normName(sc.name) === n);
    if (hit) return hit;
  }
  return null;
}

async function showScenery(ctx, id, meta) {
  let inv;
  try { inv = await api.foundry_inventory(); } catch (e) { return toastError(e); }
  if (!inv.connected) return toast("Foundry isn't connected", "Open your world as GM with Lore Studio Bridge on.", "warn", "dice", 6000);
  let sc = sceneForPage(inv.scenes, meta);
  if (!sc) {
    const pool = inv.scenes.some((x) => x.scenery) ? inv.scenes.filter((x) => x.scenery) : inv.scenes;
    if (!pool.length) return toast("No scenes in Foundry yet", "", "warn", "alert");
    const pick = h("select.input", pool.map((x) => h("option", { value: x.id }, x.folder ? `${x.name}  (${x.folder})` : x.name)));
    const ok = await modal(`Which scene is ${meta.title}?`, h("div.stack",
      meta.scene ? h("p.small.muted", { style: { margin: 0 } }, `This page is linked to “${meta.scene}”, but Foundry has no scene with that name now.`) : null,
      pick,
      h("p.tiny.faint", { style: { margin: 0 } }, "Saved for this page. Unlink it under the title.")),
    [{ label: "Cancel", kind: "ghost", value: false }, { label: "Show it", kind: "primary", icon: "map", value: true }]);
    if (!ok) return;
    sc = pool.find((x) => x.id === pick.value);
    try { await api.set_page_scene(id, sc.name); } catch (e) { toastError(e); }
  }
  try {
    const r = await api.foundry_scenery(sc.id);
    toast(r?.already ? `The players are already at ${sc.name}` : `Showing the players ${sc.name}`, "", "good", "map", 3000);
  } catch (e) { toastError(e); }
}

/** Queue a journal for Foundry and say what happens next. */
export async function sendToFoundry(call, what) {
  try {
    await call();
    const st = await api.foundry_status();
    if (st.connected) toast(`${what} sent to Foundry`, "It appears in the Journal tab in a few seconds.", "good", "dice", 5000);
    else toast(`${what} is waiting for Foundry`, "It sends once your world is open with Lore Studio Bridge on.", "info", "dice", 8000);
  } catch (e) { toastError(e); }
}

// ---- header images ------------------------------------------------------------------------

export function bannerUrl(b) {
  b = String(b || "");
  return /^https?:\/\//.test(b) ? b : "/c/" + b.split("/").map(encodeURIComponent).join("/");
}

function bannerEl(ctx, id, meta) {
  let y = Number.isFinite(Number(meta.banner_y)) && meta.banner_y !== "" && meta.banner_y != null ? Number(meta.banner_y) : 40;
  const el = h("div.page-banner", { style: { backgroundImage: `url("${bannerUrl(meta.banner).replace(/"/g, "%22")}")`, backgroundPosition: `center ${y}%` } });
  const done = btn("Done", { size: "sm", kind: "primary", onclick: async (e) => {
    e.stopPropagation();
    try { await api.set_banner(id, null, y); } catch (err) { toastError(err); }
    el.classList.remove("moving"); tools.hidden = false; done.hidden = true;
  } });
  done.hidden = true;
  const tools = h("div.banner-tools",
    btn("Change", { icon: "image", size: "sm", onclick: () => bannerDialog(ctx, id, meta) }),
    btn("Reposition", { icon: "move", size: "sm", onclick: () => { el.classList.add("moving"); tools.hidden = true; done.hidden = false; } }),
    btn("", { icon: "trash", size: "sm", title: "Remove the header image", onclick: async () => {
      try { await api.set_banner(id, null, null, true); ctx.go("lore", { id }); } catch (err) { toastError(err); }
    } }));
  el.append(tools, h("div.banner-done", done), h("div.banner-hint", "Drag to choose which part shows"));
  // drag up/down to move the image while repositioning
  el.addEventListener("pointerdown", (e) => {
    if (!el.classList.contains("moving") || e.target.closest("button")) return;
    el.setPointerCapture(e.pointerId);
    const startY = e.clientY, start = y;
    const img = new Image();
    img.src = bannerUrl(meta.banner);
    const move = (ev) => {
      // how far the image can travel depends on how much taller it is than the strip once it covers the width
      const scaled = img.naturalWidth ? (el.clientWidth / img.naturalWidth) * img.naturalHeight : el.clientHeight * 3;
      const travel = Math.max(1, scaled - el.clientHeight);
      y = Math.max(0, Math.min(100, start - ((ev.clientY - startY) / travel) * 100));
      el.style.backgroundPosition = `center ${y}%`;
    };
    const up = () => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  });
  return el;
}

async function bannerDialog(ctx, id, meta) {
  const url = h("input.input", { placeholder: "https://… (an image link)" });
  const preview = h("div.banner-preview", { style: meta.banner ? { backgroundImage: `url("${bannerUrl(meta.banner).replace(/"/g, "%22")}")` } : {} },
    meta.banner ? null : h("span.small.faint", "Choose a file, paste an image (Ctrl+V), or drop one here"));
  let picked = null;
  const show = (img, src) => { picked = img; clear(preview); preview.style.backgroundImage = `url("${src}")`; };
  const fromFile = (f) => {
    if (!f || !f.type.startsWith("image/")) return toast("That isn't an image", "", "warn", "alert");
    const r = new FileReader();
    r.onload = () => show({ data_url: r.result }, r.result);
    r.readAsDataURL(f);
  };
  const onPaste = (e) => {
    const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith("image/"));
    if (f) { e.preventDefault(); fromFile(f); }
  };
  preview.addEventListener("dragover", (e) => { e.preventDefault(); preview.classList.add("over"); });
  preview.addEventListener("dragleave", () => preview.classList.remove("over"));
  preview.addEventListener("drop", (e) => { e.preventDefault(); preview.classList.remove("over"); fromFile(e.dataTransfer.files[0]); });
  url.addEventListener("change", () => { const u = url.value.trim(); if (/^https?:\/\//.test(u)) show({ url: u }, u); });
  document.addEventListener("paste", onPaste);
  const ok = await modal(meta.banner ? "Change the header image" : "Add a header image", h("div.stack",
    preview,
    h("div.row", { style: { gap: "var(--s2)" } },
      btn("Choose a file…", { icon: "folder", onclick: async () => {
        const img = await chooseImage(ctx);
        if (!img) return;
        if (img.data_url) show(img, img.data_url);
        else { picked = img; clear(preview, h("span.small", "✓ " + img.path.split(/[\\/]/).pop())); preview.style.backgroundImage = ""; }
      } }),
      h("span.small.faint", "or")),
    h("div.field", h("label", "Image link"), url),
    h("p.tiny.faint", { style: { margin: 0 } }, "Copied into assets/banners in your campaign. Wide images work best.")),
  [{ label: "Cancel", kind: "ghost", value: false }, { label: "Use this image", kind: "primary", icon: "check", value: true }]);
  document.removeEventListener("paste", onPaste);
  if (!ok) return;
  if (!picked && /^https?:\/\//.test(url.value.trim())) picked = { url: url.value.trim() };
  if (!picked) return toast("No image chosen", "", "warn", "alert");
  try { await api.set_banner(id, picked); ctx.go("lore", { id }); } catch (e) { toastError(e); }
}

// ---- AI tag suggestions ----------------------------------------------------------

/** The AI's suggested tags for one page, shown dashed beside its real tags: click ✓ to add, ✕ to drop. */
export function suggestedChips(ctx, id) {
  const box = h("span.row.sugg-chips");
  if (aiOff()) return box;
  api.tag_suggestions().then((all) => {
    const s = all[id];
    if (!s) return;
    clear(box, h("span.tiny.faint", icon("sparkle"), " Suggested:"), s.add.map((t) => h("span.tag.sugg", "#" + t,
      h("button", { title: "Add this tag", onclick: async () => { await api.tag_accept(id, [t]).catch(toastError); ctx.reload(); } }, icon("check")),
      h("button", { title: "Not this one", onclick: async () => { await api.tag_dismiss(id, [t]).catch(toastError); ctx.reload(); } }, icon("x")))),
    s.add.length > 1 ? h("button.linkish.small", { onclick: async () => { await api.tag_accept(id).catch(toastError); ctx.reload(); } }, "Add all") : null);
  }).catch(() => {});
  return box;
}

export async function suggestTags(ctx, pageId) {
  const isSession = (pageId || "").startsWith("session:");
  const scopes = isSession ? [["page", "This session"], ["sessions", "Sessions without tags"], ["all_sessions", "Every session"]]
    : [["untagged", "Pages without tags"], ["all", "Every page"], ["sessions", "Sessions without tags"]];
  if (pageId && !isSession) scopes.unshift(["page", "This page"]);
  if (pageId === "session:") scopes.shift();          // from the sessions list: no single session picked
  if (pageId && pageId.endsWith("/index")) scopes.splice(1, 0, ["folder", "This folder"]);
  let scope = scopes[0][0];
  const info = h("p.small.muted", { style: { margin: 0 } });
  const update = async () => {
    info.textContent = "Counting…";
    try {
      const e = await api.tag_suggest_estimate(scope, pageId, pageId);
      const word = scope.includes("session") || (scope === "page" && isSession) ? "session" : "page";
      info.textContent = !e.pages ? `No ${word}s to tag here.` : `${e.pages} ${word}${e.pages === 1 ? "" : "s"} in ${e.calls} call${e.calls === 1 ? "" : "s"} to ${e.local ? "your local model" : "Claude"}` +
        (e.local ? "." : e.cost != null ? `, about ${e.cost < 0.01 ? "under 1¢" : e.cost < 1 ? Math.round(e.cost * 100) + "¢" : "$" + e.cost.toFixed(2)}.` : ".");
    } catch (err) { info.textContent = String(err.message || err); }
  };
  const seg = h("div.seg", scopes.map(([k, l]) => h("button", { type: "button", class: k === scope ? "on" : "",
    onclick: (e) => { scope = k; seg.querySelectorAll("button").forEach((x) => x.classList.remove("on")); e.currentTarget.classList.add("on"); update(); } }, l)));
  update();
  const ok = await modal("Suggest tags with AI", h("div.stack",
    seg, info),
  [{ label: "Cancel", kind: "ghost", value: false }, { label: "Suggest tags", kind: "primary", icon: "sparkle", value: true }]);
  if (!ok) return;
  try {
    await api.tag_suggest(scope, pageId, pageId);
    toast(isSession || scope.includes("session") ? "Reading your sessions" : "Reading your pages", "Suggestions appear under “Tag suggestions” as they're found.", "", "sparkle", 5000);
    ctx.go("lore", { review: "tags" });
  } catch (e) { toastError(e); }
}

function tagReview(ctx, root, sugg) {
  const ids = Object.keys(sugg).sort((a, b) => sugg[a].title.localeCompare(sugg[b].title));
  const running = h("div");
  let seen = "";
  ctx.onState((st) => {
    const jobs = (st.tasks || []).filter((j) => j.kind === "tags");
    const key = jobs.map((j) => j.id + ":" + (j.progress?.done ?? 0)).join(",");
    if (seen && key !== seen) return ctx.reload();       // new suggestions came in, or the job finished
    seen = key || "idle";
    clear(running, jobs.map((j) => h("div.notice.small", icon("sparkle"), h("span.grow", `${j.title}… ${j.progress?.total ? `${j.progress.done} of ${j.progress.total}` : ""}`))));
  });
  root.append(ctx.header({ title: "Tag suggestions", icon: "sparkle",
    actions: ids.length ? [btn("Add all", { icon: "check", kind: "primary", onclick: async () => {
      if (!(await confirmBox("Add every suggested tag?", `${ids.reduce((n, id) => n + sugg[id].add.length, 0)} tags on ${ids.length} pages and sessions.`, "Add them"))) return;
      try { const n = await api.tag_accept_all(); toast(`Added ${n} tags`, "", "good", "check", 3000); ctx.reload(); } catch (e) { toastError(e); }
    } })] : [] }), running);
  if (!ids.length) {
    root.append(card(null, empty("sparkle", "No suggestions waiting", "No suggestions. Use ✨ in the side panel to get some.",
      btn("Suggest tags", { icon: "sparkle", kind: "primary", onclick: () => suggestTags(ctx, null) }))));
    return;
  }
  root.append(card(null, h("div.sugg-list", ids.map((id) => {
    const s = sugg[id];
    return h("div.sugg-row",
      h("button.linkish.sugg-title", { onclick: () => s.kind === "session" ? ctx.go("sessions", { id: id.slice(8) }) : ctx.go("lore", { id }) },
        s.kind === "session" ? [icon("scroll"), " "] : null, s.title),
      h("div.row.wrap", { style: { gap: "var(--s2)" } },
        s.tags.map((t) => h("span.tag", "#" + t)),
        s.add.map((t) => h("span.tag.sugg", h("button.sugg-add", { title: "Add this tag", onclick: async () => { await api.tag_accept(id, [t]).catch(toastError); ctx.reload(); } }, "#" + t),
          h("button", { title: "Not this one", onclick: async () => { await api.tag_dismiss(id, [t]).catch(toastError); ctx.reload(); } }, icon("x"))))),
      h("div.row", { style: { gap: "var(--s2)" } },
        btn("Add", { size: "sm", icon: "check", onclick: async () => { await api.tag_accept(id).catch(toastError); ctx.reload(); } }),
        btn("", { size: "sm", kind: "ghost", icon: "x", title: "Dismiss all for this one", onclick: async () => { await api.tag_dismiss(id).catch(toastError); ctx.reload(); } })));
  }))));
}
