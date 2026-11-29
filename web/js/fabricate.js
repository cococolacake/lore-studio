// Recipe pages (type: recipes): their cards in the reader, and sending them to Fabricate in Foundry with a review screen.
import { api } from "./api.js";
import { h, btn, chip, clear, modal, toast, toastError } from "./dom.js";
import { icon } from "./icons.js";

export const isRecipePage = (meta) => String(meta.type || "").trim().toLowerCase() === "recipes";

/** Recipe lines as a list, so each one gets its own line in the reader. */
export function recipeMarkdown(body) {
  return String(body || "").replace(/^(Makes|Needs|Tools|Check)[ \t]*:[ \t]*(.*)$/gim, (_, key, value) => `- **${key}:** ${value.replace(/\\,/g, ",")}`);
}

/** Wrap each `##` section of a rendered recipe page in a card. */
export function recipeCards(article) {
  let cardEl = null;
  for (const el of [...article.children]) {
    if (el.tagName === "H1") cardEl = null;
    else if (el.tagName === "H2") { cardEl = h("div.recipe-card"); el.before(cardEl); }
    if (cardEl) cardEl.append(el);
  }
  return article;
}

export async function sendRecipes(ctx, id, meta) {
  let systems;
  try { systems = await api.fabricate_systems(); } catch (e) { return toastError(e); }
  if (!systems.length) return toast("No crafting systems in Fabricate", "Make one in Fabricate's manager first.", "warn", "alert", 6000);
  let sys = systems.find((s) => s.id === meta["fabricate-system"]);
  for (;;) {
    if (!sys) sys = await pickSystem(systems);
    if (!sys) return;
    let data;
    try { data = await api.fabricate_prepare(id, sys.id); } catch (e) { return toastError(e); }
    const sent = await review(data, id);
    if (sent === "system") { sys = null; continue; }
    if (sent) summary(sent, data.system.name);
    return;
  }
}

async function pickSystem(systems) {
  const sel = h("select.input", systems.map((s) => h("option", { value: s.id }, s.name)));
  const ok = await modal("Which crafting system?", h("div.stack", sel, h("p.tiny.faint", { style: { margin: 0 } }, "Saved for this page.")),
    [{ label: "Cancel", kind: "ghost", value: false }, { label: "Next", kind: "primary", value: true }]);
  return ok ? systems.find((s) => s.id === sel.value) : null;
}

const optionLabel = (c) => `${c.name}  (${c.source})`;

function itemPicker(row) {
  let cands = row.candidates;
  const sel = h("select.input");
  const fill = (value) => {
    clear(sel,
      h("option", { value: "" }, cands.length ? "Pick an item" : "No item with this name"),
      cands.map((c) => h("option", { value: c.uuid }, optionLabel(c))),
      h("option", { value: "create" }, `Create a new item called “${row.name}”`),
      h("option", { value: "search" }, "Search for another item…"));
    sel.value = value || "";
  };
  const q = h("input.input", { placeholder: "Search by name, then press Enter", style: { display: "none" } });
  q.addEventListener("keydown", async (e) => {
    if (e.key !== "Enter" || !q.value.trim()) return;
    e.preventDefault();
    try {
      const found = await api.fabricate_search(q.value);
      if (!found.length) return toast(`Nothing called “${q.value.trim()}”`, "", "warn", "search", 3000);
      const seen = new Set(found.map((c) => c.uuid));
      cands = [...found, ...cands.filter((c) => !seen.has(c.uuid))];
      fill(found[0].uuid);
      q.style.display = "none";
    } catch (err) { toastError(err); }
  });
  sel.addEventListener("change", () => {
    q.style.display = sel.value === "search" ? "" : "none";
    if (sel.value === "search") q.focus();
  });
  fill(row.pick);
  return {
    el: h("div.fab-row",
      h("div.fab-name", row.name, row.kind === "tool" ? chip("Tool", "", "box") : null),
      h("div.stack.sm", sel, q)),
    value: () => (sel.value && sel.value !== "search" ? sel.value : null),
    createIfUnpicked: () => { if (!sel.value || sel.value === "search") { fill("create"); q.style.display = "none"; } },
  };
}

function tierPicker(check, tiers) {
  const sel = h("select.input",
    h("option", { value: "" }, "No difficulty tier"),
    tiers.map((t) => h("option", { value: t.id }, t.name)));
  sel.value = check.tier || "";
  return { el: h("div.fab-row", h("div.fab-name", `Check: ${check.name}`), sel), value: () => sel.value };
}

async function review(data, id) {
  // names that still need a pick come first, so a long page doesn't hide them among the matched ones
  data.rows.sort((x, y) => Number(!!x.pick) - Number(!!y.pick));
  const items = data.rows.map(itemPicker);
  const tiers = data.checks.map((c) => tierPicker(c, data.tiers));
  const count = `${data.recipes.length} recipe${data.recipes.length === 1 ? "" : "s"}`;
  const send = () => api.fabricate_send(id, data.system.id,
    Object.fromEntries(data.rows.map((r, i) => [r.key, items[i].value()])),
    Object.fromEntries(data.checks.map((c, i) => [c.name, tiers[i].value()])),
    data.units);

  const settled = data.rows.every((r) => r.pick) && data.checks.every((c) => c.tier) && !data.problems.length;
  if (settled) {
    const r = await modal(`Send ${count} to ${data.system.name}?`,
      h("p.muted", { style: { margin: 0 } }, "Every name is matched to an item already. Recipes sent before are updated."),
      [{ label: "Cancel", kind: "ghost", value: false }, { label: "Review matches", kind: "ghost", value: "review" },
        { label: "Send", kind: "primary", icon: "send", value: "send" }]);
    if (!r) return null;
    if (r === "send") return run(send);
  }

  const missingTiers = data.checks.filter((c) => !c.tier).map((c) => c.name);
  const createAll = items.some((p) => !p.value()) ? btn("Create all missing", { icon: "plus", kind: "ghost", size: "sm", onclick: () => {
    items.forEach((p) => p.createIfUnpicked());
    createAll.parentElement.remove();
  } }) : null;
  const body = h("div.stack",
    data.problems.map((p) => h("div.notice.warn", icon("alert"), h("div", p))),
    !data.tiers.length && data.checks.length ? h("div.notice", icon("info"),
      h("div", "This crafting system has no difficulty tiers, so the Check lines are skipped. Add tiers in Fabricate under Checks › Crafting.")) : null,
    data.tiers.length && missingTiers.length ? h("div.notice", icon("info"),
      h("div", `No tier is called ${missingTiers.map((n) => `“${n}”`).join(", ")}. Pick one below.`)) : null,
    createAll ? h("div.row", h("div.spacer"), createAll) : null,
    items.length ? h("div.fab-list", items.map((p) => p.el)) : null,
    data.tiers.length && tiers.length ? h("div.fab-list", tiers.map((p) => p.el)) : null);
  for (;;) {
    const r = await modal(`Send ${count} to ${data.system.name}`, body,
      [{ label: "Other crafting system", kind: "ghost", value: "system" }, { label: "Cancel", kind: "ghost", value: false },
        { label: "Send", kind: "primary", icon: "send", value: "send" }], { wide: true });
    if (r !== "send") return r === "system" ? "system" : null;
    const unpicked = data.rows.filter((_, i) => !items[i].value()).map((row) => row.name);
    if (!unpicked.length) return run(send);
    toast("Some names have no item yet", `Pick or create one for ${unpicked.join(", ")}.`, "warn", "alert", 6000);
  }
}

async function run(send) {
  toast("Sending recipes to Fabricate…", "", "info", "send", 3000);
  try { return await send(); } catch (e) { toastError(e); return null; }
}

function summary(res, systemName) {
  const parts = [res.created ? `${res.created} created` : "", res.updated ? `${res.updated} updated` : ""].filter(Boolean);
  if (!res.failed.length) return toast(`Recipes sent to ${systemName}`, parts.join(", ") || "", "good", "check", 5000);
  modal(`Some recipes didn't go through`, h("div.stack",
    parts.length ? h("p.muted", { style: { margin: 0 } }, parts.join(", ") + ".") : null,
    h("div.fab-list", res.failed.map((f) => h("div.fab-row", h("div.fab-name", f.name), h("div.small", f.error))))),
  [{ label: "OK", kind: "primary", value: true }]);
}

// ---- the recipe form in the page editor -----------------------------------------------------------------

/** The page's crafting system's difficulty tiers, or none while Foundry isn't connected. */
export async function pageTiers(meta) {
  if (!meta["fabricate-system"] || !(await api.foundry_status().catch(() => ({}))).connected) return [];
  const systems = await api.fabricate_systems().catch(() => []);
  return systems.find((s) => s.id === meta["fabricate-system"])?.tiers || [];
}

let listId = 0;

/** Edits `page` ({intro, recipes}) in place and calls onChange after every edit. Tiers can arrive later, from Foundry. */
export function recipeForm(page, { names, tiers: tiersLater, onChange }) {
  let tiers = [];
  // the page's own names count too, so they're suggested before it's saved
  const own = page.recipes.flatMap((r) => [...r.makes, ...r.needs].map((n) => n.name).concat(r.tools)).filter(Boolean);
  const known = new Set([...names, ...own]);
  const list = h("datalist", { id: `recipe-names-${++listId}` }, [...known].map((n) => h("option", { value: n })));
  let searchTimer = null;
  const lookUp = (text) => {
    clearTimeout(searchTimer);
    if (text.trim().length < 2) return;
    searchTimer = setTimeout(async () => {
      const found = await api.fabricate_search(text).catch(() => []);
      for (const item of found) if (!known.has(item.name)) { known.add(item.name); list.append(h("option", { value: item.name })); }
    }, 400);
  };
  const nameInput = (value, set, placeholder) => h("input.input", { value, placeholder, list: list.id,
    oninput: (e) => { set(e.target.value); onChange(); lookUp(e.target.value); } });

  const root = h("div.stack.recipe-form");
  const redraw = () => { clear(root, list, intro, page.recipes.map(recipeCard), btn("Add recipe", { icon: "plus", onclick: () => {
    page.recipes.push({ name: "", makes: [{ qty: 1, name: "" }], needs: [{ qty: 1, name: "" }], tools: [], check: "", description: "" });
    onChange(); redraw(); root.querySelectorAll(".recipe-edit .recipe-name")[page.recipes.length - 1]?.focus();
  } })); };
  const changed = () => { onChange(); redraw(); };

  const intro = h("div.field", h("label", "Page text"),
    h("textarea.input", { rows: 3, value: page.intro, oninput: (e) => { page.intro = e.target.value; onChange(); } }));

  function amounts(label, rows) {
    return h("div.field", h("label", label),
      h("div.stack.sm",
        rows.map((row, i) => h("div.recipe-amount",
          h("input.input", { type: "number", min: 1, step: 1, value: row.qty, "aria-label": `${label} quantity`,
            oninput: (e) => { row.qty = Math.max(1, Math.floor(Number(e.target.value)) || 1); onChange(); },
            onchange: (e) => { e.target.value = row.qty; } }),
          nameInput(row.name, (v) => { row.name = v; }, "Name"),
          btn("", { icon: "x", kind: "ghost", size: "sm", title: `Remove from ${label}`, onclick: () => { rows.splice(i, 1); changed(); } }))),
        h("div", btn("Add", { icon: "plus", kind: "ghost", size: "sm", onclick: () => { rows.push({ qty: 1, name: "" }); changed(); } }))));
  }

  function tools(r) {
    return h("div.field", h("label", "Tools"),
      h("div.stack.sm",
        r.tools.map((tool, i) => h("div.recipe-tool",
          nameInput(tool, (v) => { r.tools[i] = v; }, "Tool"),
          btn("", { icon: "x", kind: "ghost", size: "sm", title: "Remove tool", onclick: () => { r.tools.splice(i, 1); changed(); } }))),
        h("div", btn("Add", { icon: "plus", kind: "ghost", size: "sm", onclick: () => { r.tools.push(""); changed(); } }))));
  }

  function check(r) {
    if (!tiers.length) return h("div.field", h("label", "Check"),
      h("input.input", { value: r.check, placeholder: "A difficulty tier, like Moderate", oninput: (e) => { r.check = e.target.value; onChange(); } }));
    const names = tiers.map((t) => t.name);
    // tiers match without case on Send, so "easy" is the Easy tier here too
    const current = names.find((n) => n.toLowerCase() === r.check.trim().toLowerCase()) ?? r.check;
    const sel = h("select.input", { onchange: (e) => { r.check = e.target.value; onChange(); } },
      h("option", { value: "" }, "No check"),
      current && !names.includes(current) ? h("option", { value: current }, `${current} (not a tier in this system)`) : null,
      names.map((n) => h("option", { value: n }, n)));
    sel.value = current;
    return h("div.field", h("label", "Check"), sel);
  }

  function recipeCard(r, i) {
    const move = (to) => { page.recipes.splice(to, 0, page.recipes.splice(i, 1)[0]); changed(); };
    return h("section.card.recipe-edit",
      h("div.row.nowrap",
        h("input.input.recipe-name", { value: r.name, placeholder: "Recipe name", "aria-label": "Recipe name",
          oninput: (e) => { r.name = e.target.value; onChange(); } }),
        btn("", { icon: "dup", kind: "ghost", size: "sm", title: "Duplicate", onclick: () => { page.recipes.splice(i + 1, 0, { ...structuredClone(r), name: `${r.name} (copy)` }); changed(); } }),
        btn("", { icon: "up", kind: "ghost", size: "sm", title: "Move up", disabled: i === 0, onclick: () => move(i - 1) }),
        btn("", { icon: "down", kind: "ghost", size: "sm", title: "Move down", disabled: i === page.recipes.length - 1, onclick: () => move(i + 1) }),
        btn("", { icon: "trash", kind: "ghost danger", size: "sm", title: "Delete recipe", onclick: () => { page.recipes.splice(i, 1); changed(); } })),
      amounts("Makes", r.makes),
      amounts("Needs", r.needs),
      h("div.grid.c2", tools(r), check(r)),
      h("div.field", h("label", "Description"),
        h("textarea.input", { rows: 2, value: r.description, oninput: (e) => { r.description = e.target.value; onChange(); } })));
  }

  redraw();
  Promise.resolve(tiersLater).then((t) => { if (t?.length) { tiers = t; redraw(); } });
  return root;
}
