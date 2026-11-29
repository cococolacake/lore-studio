// Fabricate crafting recipes from Lore Studio recipe pages: list crafting systems, match names to items, then build
// the components, tools and recipes through Fabricate's API.

function api() {
  if (!game.modules.get("fabricate")?.active || !game.fabricate?.getRecipeManager)
    throw new Error("Fabricate isn't active in this world. Turn it on in Manage Modules, then try again.");
  return { systems: game.fabricate.getCraftingSystemManager(), recipes: game.fabricate.getRecipeManager() };
}

function system(mgr, id) {
  const sys = mgr.getSystem(id);
  if (!sys) throw new Error("That crafting system isn't in Fabricate any more. Pick another one.");
  return sys;
}

// A recipe picks one of its system's named difficulty tiers, read from the check slot its resolution mode rolls
// (Fabricate's CRAFTING_CHECK_SLOTS). Tiers still apply under a dynamic DC: the macro starts from the tier's DC.
const SLOTS = { simple: "simple", routedByIngredients: "simple", routedByCheck: "routed", iterative: "routed", progressive: "progressive" };
const ALCHEMY_SLOTS = { simple: "simple", tiered: "routed" };

function tiers(sys) {
  const mode = sys.resolutionMode || "simple";
  const slot = mode === "alchemy" ? ALCHEMY_SLOTS[sys.alchemy?.checkMode] : SLOTS[mode];
  const check = slot ? sys.craftingCheck?.[slot] : null;
  if (!check || (slot === "routed" && check.type === "fixed")) return [];
  return (check.tiers || []).filter((t) => t?.id).map((t) => ({ id: t.id, name: t.name || t.id }));
}

// Fabricate's own store, so units it seeds for older worlds count too.
function units() {
  let cfg = {};
  try { cfg = game.fabricate.getCurrencyConfigStore?.()?.get?.() || game.settings.get("fabricate", "currencyConfig") || {}; } catch {}
  return (cfg.units || []).filter((u) => u?.id).map((u) => ({ id: u.id, names: [u.id, u.abbreviation, u.abbr, u.label, u.name].filter(Boolean) }));
}

const sources = (x) => [x.registeredItemUuid, x.originItemUuid, ...(x.aliasItemUuids || [])].filter(Boolean);
const norm = (s) => String(s || "").trim().toLowerCase();

// Every item in the world and in Item compendiums, indexed once per request (packs answer from Foundry's cache).
async function allItems() {
  const out = game.items.map((i) => ({ uuid: i.uuid, name: i.name, img: i.img, source: "World" }));
  for (const pack of game.packs.filter((p) => p.documentName === "Item")) {
    const index = await pack.getIndex({ fields: ["img"] });
    for (const e of index) out.push({ uuid: e.uuid || `Compendium.${pack.collection}.Item.${e._id}`, name: e.name, img: e.img, source: pack.title });
  }
  return out;
}

function lookup(names, library, pool) {
  const out = {};
  for (const name of names) {
    const want = norm(name);
    const seen = new Set();
    const found = [];
    for (const c of library.filter((x) => norm(x.name || x.label) === want)) {
      const uuid = sources(c)[0];
      if (uuid && !seen.has(uuid)) { seen.add(uuid); found.push({ uuid, name: c.name || c.label, img: c.img, source: "Already in this crafting system", component: true }); }
    }
    for (const i of pool.filter((x) => norm(x.name) === want)) if (!seen.has(i.uuid)) { seen.add(i.uuid); found.push(i); }
    out[name] = found;
  }
  return out;
}

async function itemFolder() {
  return game.folders.find((f) => f.type === "Item" && f.name === "Lore Studio")
    || Folder.create({ name: "Lore Studio", type: "Item", color: "#9381FF" });
}

function plainItemType() {
  const types = game.documentTypes?.Item || [];
  return types.includes("loot") ? "loot" : types.find((t) => t !== "base") || "base";
}

export const fabricateHandlers = {
  async fabricate_systems() {
    return api().systems.getSystems().map((s) => ({ id: s.id, name: s.name || s.id, tiers: tiers(s) }));
  },

  async fabricate_search(a) {
    const want = norm(a.query);
    if (!want) return [];
    return (await allItems()).filter((i) => norm(i.name).includes(want)).slice(0, 40);
  },

  async fabricate_resolve(a) {
    const { systems } = api();
    const sys = system(systems, a.system);
    const pool = await allItems();
    const known = {};
    for (const uuid of a.known || []) {
      const doc = await fromUuid(uuid).catch(() => null);
      if (doc?.documentName === "Item") known[uuid] = { uuid, name: doc.name, img: doc.img, source: doc.pack ? game.packs.get(doc.pack)?.title || doc.pack : "World" };
    }
    return {
      system: { id: sys.id, name: sys.name || sys.id },
      units: units(), tiers: tiers(sys), known,
      items: lookup(a.items || [], systems.getComponentsForSystem(sys.id), pool),
      tools: lookup(a.tools || [], systems.getToolsForSystem(sys.id), pool),
    };
  },

  async fabricate_apply(a) {
    const { systems, recipes } = api();
    system(systems, a.system);
    const made = { items: {}, tools: {} };

    // names picked as "create": a plain item each, shared by the ingredient and tool that use the same name
    const created = {};
    const toCreate = [...Object.entries(a.items || {}), ...Object.entries(a.tools || {})].filter(([, uuid]) => !uuid).map(([n]) => n);
    if (toCreate.length) {
      const folder = await itemFolder();
      for (const name of new Set(toCreate)) {
        if (created[norm(name)]) continue;
        const item = await Item.create({ name, type: plainItemType(), folder: folder?.id });
        created[norm(name)] = item.uuid;
      }
    }

    const componentOf = {};
    for (const [name, picked] of Object.entries(a.items || {})) {
      const uuid = picked || created[norm(name)];
      const have = systems.getComponentsForSystem(a.system).find((c) => sources(c).includes(uuid));
      componentOf[name] = have ? have.id : (await systems.addItemFromUuid(a.system, uuid)).item.id;
      made.items[name] = uuid;
    }
    const toolOf = {};
    for (const [name, picked] of Object.entries(a.tools || {})) {
      const uuid = picked || created[norm(name)];
      const have = systems.getToolsForSystem(a.system).find((t) => sources(t).includes(uuid));
      toolOf[name] = have ? have.id : (await systems.addToolFromUuid(a.system, uuid)).item.id;
      made.tools[name] = uuid;
    }

    const out = [];
    for (const r of a.recipes || []) {
      const data = {
        name: r.name, description: r.description || "", craftingSystemId: a.system, checkTierId: r.tier || null,
        toolIds: r.tools.map((t) => toolOf[t]),
        ingredientSets: [{ id: "default", name: "Default", ingredientGroups: [
          ...r.needs.map((n, i) => ({ id: `group-${i + 1}`, name: n.name, options: [{ quantity: n.qty, match: { type: "component", componentId: componentOf[n.name] } }] })),
          ...r.coins.map((c, i) => ({ id: `coins-${i + 1}`, name: c.unit, options: [{ quantity: 1, match: { type: "currency", unit: c.unit, amount: c.amount } }] })),
        ] }],
        resultGroups: [{ id: "default", name: "Default", results: [
          ...r.makes.map((m, i) => ({ id: `result-${i + 1}`, kind: "component", componentId: componentOf[m.name], quantity: m.qty })),
          ...r.makeCoins.map((c, i) => ({ id: `coins-result-${i + 1}`, kind: "currency", unit: c.unit, quantity: c.amount })),
        ] }],
      };
      try {
        if (r.id && recipes.getRecipe(r.id)) {
          await recipes.updateRecipe(r.id, data, { notify: false });
          out.push({ key: r.key, id: r.id, action: "updated" });
        } else {
          const rec = await recipes.createRecipe(data, { notify: false });
          out.push({ key: r.key, id: rec.id, action: "created" });
        }
      } catch (e) {
        out.push({ key: r.key, action: "failed", error: String(e.message || e) });
      }
    }
    ui.notifications?.info(`Lore Studio sent ${out.filter((x) => x.action !== "failed").length} recipes to Fabricate.`);
    return { ...made, recipes: out };
  },
};
