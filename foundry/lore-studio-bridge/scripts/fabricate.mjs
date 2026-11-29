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

const FOLDER = "Lore Studio";

// A "Create a new item" placeholder: an item in the Lore Studio folder with no description. Lore Studio prefers any
// real item with the same name, such as one imported later with Plutonium. A GM's own items elsewhere never count.
function isBlank(uuid) {
  const doc = String(uuid).startsWith("Item.") ? game.items.get(uuid.split(".")[1]) : null;
  let inFolder = false;
  for (let f = doc?.folder; f; f = f.folder) if (f.name === FOLDER) { inFolder = true; break; }
  return inFolder && !String(doc.system?.description?.value ?? "").replace(/<[^>]*>/g, "").trim();
}

const alive = (uuid) => { try { return !!fromUuidSync(uuid, { strict: false }); } catch { return false; } };

const worldEntry = (i) => {
  const blank = isBlank(i.uuid);
  return { uuid: i.uuid, name: i.name, img: i.img, source: blank ? "World, blank" : "World", blank };
};

// Every item in the world and in Item compendiums, indexed once per request (packs answer from Foundry's cache).
async function allItems() {
  const out = game.items.map(worldEntry);
  for (const pack of game.packs.filter((p) => p.documentName === "Item")) {
    const index = await pack.getIndex({ fields: ["img"] });
    for (const e of index) out.push({ uuid: e.uuid || `Compendium.${pack.collection}.Item.${e._id}`, name: e.name, img: e.img, source: pack.title });
  }
  return out;
}

// Grouped by name once, so a page with hundreds of names doesn't scan every compendium item for each one.
function byName(list, nameOf) {
  const map = new Map();
  for (const x of list) {
    const key = norm(nameOf(x));
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(x);
  }
  return map;
}

function lookup(names, library, pool) {
  const lib = byName(library, (x) => x.name || x.label);
  const items = byName(pool, (x) => x.name);
  const out = {};
  for (const name of names) {
    const want = norm(name);
    const seen = new Set();
    const found = [];
    for (const c of lib.get(want) || []) {
      // a component whose item was deleted (a blank Lore Studio item replaced by a real one, say) isn't a match any more
      const uuid = sources(c).find(alive);
      if (uuid && !seen.has(uuid)) {
        seen.add(uuid);
        const blank = isBlank(uuid);
        found.push({ uuid, name: c.name || c.label, img: c.img, source: blank ? "Already in this crafting system, blank" : "Already in this crafting system", component: true, blank });
      }
    }
    for (const i of items.get(want) || []) if (!seen.has(i.uuid)) { seen.add(i.uuid); found.push(i); }
    out[name] = found;
  }
  return out;
}

async function itemFolder() {
  return game.folders.find((f) => f.type === "Item" && f.name === FOLDER)
    || Folder.create({ name: FOLDER, type: "Item", color: "#9381FF" });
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
      if (doc?.documentName === "Item") known[uuid] = doc.pack ? { uuid, name: doc.name, img: doc.img, source: game.packs.get(doc.pack)?.title || doc.pack } : worldEntry(doc);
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

    // names picked as "create": a plain item each, shared by the ingredient and tool that use the same name, made in one call
    const created = {};
    const toCreate = [...Object.entries(a.items || {}), ...Object.entries(a.tools || {})]
      .filter(([, uuid]) => !uuid).map(([n]) => n).filter((n, i, all) => all.findIndex((m) => norm(m) === norm(n)) === i);
    if (toCreate.length) {
      const folder = await itemFolder();
      // matched by name, since another module's hook can veto one item and shift the order
      for (const doc of await Item.createDocuments(toCreate.map((name) => ({ name, type: plainItemType(), folder: folder?.id }))))
        created[norm(doc.name)] = doc.uuid;
    }

    // components are saved once at the end, as Fabricate's batch import does
    const componentOf = {};
    const registrations = [];
    const held = systems.getComponentsForSystem(a.system);
    let changed = false;
    // saved in finally, as Fabricate's addItemsFromPack does, so a failure partway doesn't leave unsaved components behind
    try {
      for (const [name, picked] of Object.entries(a.items || {})) {
        const uuid = picked || created[norm(name)];
        const have = held.find((c) => sources(c).includes(uuid));
        if (have) componentOf[name] = have.id;
        else {
          const res = await systems.addItemFromUuid(a.system, uuid, { persist: false, registrations });
          componentOf[name] = res.item.id;
          changed ||= res.action !== "skipped";
        }
        made.items[name] = uuid;
      }
    } finally {
      if (changed) await systems.save();
      const { error } = await systems.flushWorldComponentRegistrations(registrations);
      if (error) ui.notifications?.warn("Lore Studio Bridge: Fabricate's world Component catalogue couldn't be updated.");
    }

    const toolOf = {};
    for (const [name, picked] of Object.entries(a.tools || {})) {
      const uuid = picked || created[norm(name)];
      const have = systems.getToolsForSystem(a.system).find((t) => sources(t).includes(uuid));
      toolOf[name] = have ? have.id : (await systems.addToolFromUuid(a.system, uuid)).item.id;
      made.tools[name] = uuid;
    }

    // new recipes go through one importRecipes call; recipes sent before are updated in memory (updateRecipe's lighter
    // checks, so one Fabricate has disabled still updates) and saved once
    const fresh = [];
    const out = [];
    let updated = false;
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
      if (r.id && recipes.getRecipe(r.id)) {
        try {
          await recipes.updateRecipe(r.id, data, { notify: false, persist: false });
          out.push({ key: r.key, id: r.id, action: "updated" });
          updated = true;
        } catch (e) {
          out.push({ key: r.key, action: "failed", error: String(e.message || e) });
        }
      } else {
        const id = foundry.utils.randomID();
        fresh.push({ ...data, id });
        out.push({ key: r.key, id, action: "created" });
      }
    }
    if (updated) await recipes.save();
    if (fresh.length) {
      const { conflicts } = await recipes.importRecipes(fresh, false);
      for (const c of conflicts || []) {
        const row = out.find((x) => x.id === c.recipeId);
        if (row) Object.assign(row, { action: "failed", id: undefined, error: (c.errors || []).join(" ") || String(c.reason || "") });
      }
    }
    return { ...made, recipes: out };
  },
};
