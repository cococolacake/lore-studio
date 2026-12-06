// A tiny stand-in for a Foundry VTT world, enough to run the Lore Studio Bridge module against Lore Studio in tests.
const [url, token, modulePath] = process.argv.slice(2);
const hooks = {};
globalThis.Hooks = { on: (n, f) => (hooks[n] ??= []).push(f), once: (n, f) => (hooks[n] ??= []).push(f) };
const call = async (n, ...a) => { for (const f of hooks[n] || []) await f(...a); };
const vals = { enabled: true, url, token };
globalThis.window = { location: { origin: "http://100.64.0.5:30000" } };
globalThis.CONST = { DOCUMENT_OWNERSHIP_LEVELS: { OBSERVER: 2, NONE: 0 }, JOURNAL_ENTRY_PAGE_FORMATS: { HTML: 1 } };
globalThis.ui = { notifications: { info() {}, warn() {} } };
globalThis.DOMParser = class { parseFromString(s) { return { body: { textContent: String(s).replace(/<[^>]+>/g, "") } }; } };
const coll = (arr) => Object.assign(arr, { contents: arr, get: (id) => arr.find((x) => x.id === id), getName: (n) => arr.find((x) => x.name === n) });
const log = [];
const tables = coll([{ id: "t1", name: "Wild Magic", formula: "1d20", folder: null,
  draw: async () => ({ roll: { total: 7 }, results: [{ description: "<p>You turn blue.</p>" }] }) }]);
const sheetOpened = [];
const actors = coll([{ id: "a1", name: "Goblin", type: "npc", img: "icons/goblin.png", folder: { name: "Monsters" },
  system: { attributes: { ac: { value: 15 }, hp: { value: 7, max: 7 }, movement: { walk: 30 }, senses: { darkvision: 60 } },
    details: { cr: 0.25, type: { value: "humanoid" }, alignment: "neutral evil", biography: { value: "<p>Sneaky.</p>" } },
    abilities: { str: { value: 8, mod: -1 }, dex: { value: 14, mod: 2 } }, traits: { size: "sm" } },
  items: { contents: [{ name: "Scimitar", type: "weapon", system: { description: { value: "<p>Slash.</p>" } } }] },
  sheet: { render: () => sheetOpened.push("a1") },
  getTokenDocument: async (d) => ({ toObject: () => ({ actorId: "a1", ...d }) }) }]);
// monster maker: full actor data, compendiums, creating and updating actors
const goblin = actors[0];
goblin.toObject = () => ({ _id: "a1", name: "Goblin", type: "npc", system: { ...goblin.system, abilities: { str: { value: 8 }, dex: { value: 14, proficient: 1 }, con: { value: 10 }, int: { value: 10 }, wis: { value: 8 }, cha: { value: 8 } },
  attributes: { ...goblin.system.attributes, ac: { flat: 15 }, hp: { value: 7, max: 7, formula: "2d6" } }, skills: { ste: { value: 2 } } },
  items: [{ name: "Scimitar", type: "weapon", system: { description: { value: "<p>Melee Weapon Attack: [[/r 1d20+4]]{+4} to hit. Hit: 5 ([[/r 1d6+2]]{1d6 + 2}) slashing damage.</p>" },
    activities: { x: { activation: { type: "action" } } } } }] });
// a wizard 5 with a broken level-up: level 4 never got hit points, so the GM added a +40 bonus to cover it
const wizard = { id: "cls1", name: "Wizard", type: "class", system: { levels: 5, hd: { denomination: "d6" }, isOriginalClass: true },
  _source: { system: { advancement: [{ _id: "adv1", type: "HitPoints", value: { 1: "max", 2: "avg", 3: 3, 5: "avg" } }] } },
  update: async (u) => { wizard._source.system.advancement = u["system.advancement"]; log.push("wizard hp " + JSON.stringify(u["system.advancement"][0].value)); } };
const jane = { id: "pc1", name: "Jane Roe", type: "character", img: "icons/jane.png", folder: null,
  _source: { system: { attributes: { hp: { max: null, bonuses: { overall: "40", level: "" } } } } },
  system: { details: { level: 5, race: "Elf" }, abilities: { str: { value: 8, mod: -1 }, int: { value: 18, mod: 4 }, con: { value: 14, mod: 2 } },
    attributes: { hp: { value: 30, max: 75 }, ac: { value: 13 }, movement: { walk: 30 }, spell: { dc: 15 } }, skills: { prc: { passive: 14 } } },
  classes: { wizard }, items: coll([{ type: "background", name: "Sage" }, wizard]),
  update: async (u) => {
    const hp = jane._source.system.attributes.hp;
    if ("system.attributes.hp.bonuses.overall" in u) hp.bonuses.overall = u["system.attributes.hp.bonuses.overall"];
    if ("system.attributes.hp.max" in u) hp.max = u["system.attributes.hp.max"];
    log.push("jane " + JSON.stringify(u));
  } };
actors.push(jane);
// shop sales: Jane can buy things, and so can the party's group sheet
Object.assign(jane, { hasPlayerOwner: true, createEmbeddedDocuments: async (t, docs) => { for (const d of docs) jane.items.push({ ...d, update: async (u) => { d.system.quantity = u["system.quantity"]; } }); } });
jane.system.currency = { pp: 0, gp: 10, ep: 0, sp: 0, cp: 0 };
const janeUpdate = jane.update;
jane.update = async (u) => { if (u["system.currency"]) { jane.system.currency = u["system.currency"]; return; } return janeUpdate(u); };
const partySheet = { id: "grp1", name: "The Party", type: "group", system: { currency: { gp: 1 } }, items: coll([]),
  createEmbeddedDocuments: async (t, docs) => { partySheet.items.push(...docs); }, update: async (u) => { partySheet.system.currency = u["system.currency"]; } };
actors.push(partySheet);
const worldItems = coll([{ id: "i1", name: "Rope", type: "loot", toObject: () => ({ _id: "i1", name: "Rope", type: "loot", system: { quantity: 5, weight: 10 } }) }]);
// Scarlett-style: a homebrew class with no hit point record, max HP set by hand
const hbClass = { id: "cls2", name: "Alternate Paladin", type: "class", system: { levels: 8, hd: { denomination: "d10" }, isOriginalClass: true },
  _source: { system: { advancement: [{ _id: "sc1", type: "ScaleValue" }] } },
  update: async (u) => { hbClass._source.system.advancement = u["system.advancement"]; recompute(mara); log.push("paladin adv " + JSON.stringify(u["system.advancement"])); } };
const mara = { id: "pc2", name: "Mara Vey", type: "character", img: "", folder: null,
  _source: { system: { attributes: { hp: { max: 84, value: 60, bonuses: { overall: "", level: "" } } } } },
  system: { details: { level: 8 }, abilities: { con: { value: 16, mod: 3 } }, attributes: { hp: { value: 60, max: 84 }, ac: { value: 21 }, movement: { walk: 30 } }, skills: {} },
  classes: { paladin: hbClass }, items: coll([hbClass]) };
function recompute(actor) {
  const src = actor._source.system.attributes.hp;
  let max = src.max;
  if (max === null || max === undefined) {
    max = 0;
    for (const c of Object.values(actor.classes)) {
      const adv = (c._source.system.advancement || []).find((x) => x.type === "HitPoints");
      const die = Number(c.system.hd.denomination.slice(1));
      for (let l = 1; l <= c.system.levels; l++) { const v = adv?.value?.[l]; max += v === "max" ? die : v === "avg" ? die / 2 + 1 : Number(v) || 0; }
    }
    if (max) max += actor.system.abilities.con.mod * actor.system.details.level + (Number(src.bonuses?.overall) || 0);
  }
  actor.system.attributes.hp.max = max;
  actor.system.attributes.hp.value = Math.min(src.value ?? 0, max);
}
mara.update = async (u) => {
  const hp = mara._source.system.attributes.hp;
  if ("system.attributes.hp.max" in u) hp.max = u["system.attributes.hp.max"];
  if ("system.attributes.hp.bonuses.overall" in u) hp.bonuses.overall = u["system.attributes.hp.bonuses.overall"];
  if ("system.attributes.hp.value" in u) hp.value = u["system.attributes.hp.value"];
  recompute(mara);
  log.push("mara " + JSON.stringify(u));
};
actors.push(mara);
// a homebrew fighter imported from 5etools: the class's identifier is "alternate-fighter", but one exploit points at
// @scale.fighter.exploit-die, the Exploit Dice feature has a fixed 4 uses, and another exploit has a fixed d6
const getP = (o, path) => path.split(".").reduce((x, k) => (x == null ? undefined : x[k]), o);
const setP = (o, path, v) => { const ks = path.split("."); const last = ks.pop(); let x = o; for (const k of ks) x = x[k] ??= {}; if (last.startsWith("-=")) delete x[last.slice(2)]; else x[last] = v; };
// like a real world: saving the advancement list merges each entry with the stored one of the same id, so
// level keys left out of a scale value survive (with an empty value if its type changed)
const deepMerge = (o, n) => { if (!o || typeof o !== "object" || !n || typeof n !== "object" || Array.isArray(n)) return n;
  const out = { ...o }; for (const [k, v] of Object.entries(n)) out[k] = deepMerge(o[k], v); return out; };
const mergeAdv = (old, nu) => nu.map((e) => { const o = old.find((x) => x._id === e._id); if (!o) return e;
  const m = deepMerge(o, e);
  if (m.configuration?.type === "number") for (const [lv, v] of Object.entries(m.configuration.scale || {})) if (!("value" in v)) m.configuration.scale[lv] = { value: null };
  return m; });
const scaleCalc = (actor) => {
  const out = {};
  for (const it of actor.items) {
    if (it.type !== "class" && it.type !== "subclass") continue;
    const ci = it.system.identifier, lvl = it.system.levels;
    for (const a of it._source.system.advancement || []) {
      if (a.type !== "ScaleValue") continue;
      let cur = null;
      for (const [lv, v] of Object.entries(a.configuration?.scale || {}).sort((x, y) => x[0] - y[0])) if (Number(lv) <= lvl) cur = v;
      if (cur && a.configuration.type === "number" && cur.value == null) { (out[ci] ??= {})[a.configuration.identifier] = { value: null }; continue; }
      if (cur) (out[ci] ??= {})[a.configuration.identifier] = a.configuration.type === "dice" ? { ...cur, formula: `${cur.number ?? ""}d${cur.faces}`, die: `d${cur.faces}` } : { value: cur.value };
    }
  }
  actor.system.scale = out;
  for (const it of actor.items) if (it._source.system.uses) it.system.uses = { max: Number(globalThis.Roll.replaceFormulaData(it._source.system.uses.max, actor.getRollData())) || 0 };
};
globalThis.Roll = { replaceFormulaData: (f, data, o = {}) => String(f).replace(/@([\w.-]+)/g, (m, path) => {
  const v = getP(data, path); return v == null ? (o.missing ?? m) : typeof v === "object" ? (v.formula ?? v.value ?? o.missing ?? m) : String(v); }),
  validate: (f) => !/[{}\[\]]/.test(f) };
const fItem = (d) => { const it = { ...d, _source: { system: JSON.parse(JSON.stringify(d.system)) }, system: { ...d.system },
  update: async (u) => { for (const [k, v] of Object.entries(u)) setP(it._source, k, k === "system.advancement" && Array.isArray(v) ? mergeAdv(getP(it._source, k) || [], v) : v); log.push(`${it.name} ` + Object.keys(u).join(",")); scaleCalc(riley); } };
  return it; };
const altFighter = fItem({ id: "cls3", name: "Fighter (Alternate)", type: "class", system: { levels: 7, identifier: "alternate-fighter", advancement: [
  { _id: "sv1", type: "ScaleValue", title: "Exploit Die", configuration: { identifier: "exploit-die", type: "dice", scale: { 2: { number: null, faces: 6 }, 7: { number: null, faces: 8 } } } },
  { _id: "sv2", type: "ScaleValue", title: "Exploit Dice", configuration: { identifier: "exploit-dice", type: "number", scale: { 2: { value: 2 }, 3: { value: 4 }, 7: { value: 5 } } } }] } });
const featExploitDice = fItem({ id: "ft1", name: "Exploit Dice", type: "feat", img: "", system: { description: { value: "<p>You have a number of Exploit Dice.</p>" },
  uses: { spent: 0, max: "4", recovery: [{ period: "sr", type: "recoverAll" }] }, activities: {} } });
const featTrip = fItem({ id: "ft2", name: "Trip", type: "feat", img: "", system: { description: { value: "<p>Expend an Exploit Die to knock a creature down.</p>" },
  activities: { act1: { type: "damage", name: "Trip", damage: { parts: [{ number: 1, denomination: 6, bonus: "", types: ["bludgeoning"] }] } } } } });
const featParry = fItem({ id: "ft3", name: "Parry", type: "feat", img: "", system: { description: { value: "<p>Reduce damage by your Exploit Die.</p>" },
  activities: { act2: { type: "utility", name: "Parry", roll: { formula: "@scale.fighter.exploit-die + @abilities.dex.mod" } } } } });
const riley = { id: "pc3", name: "Riley Moss", type: "character", img: "", folder: null, _source: { system: { attributes: { hp: { max: 60 } } } },
  system: { details: { level: 7 }, abilities: { dex: { value: 16, mod: 3 } }, attributes: { hp: { value: 60, max: 60 } } },
  classes: { "alternate-fighter": altFighter }, items: coll([altFighter, featExploitDice, featTrip, featParry]) };
riley.getRollData = () => ({ scale: riley.system.scale, abilities: riley.system.abilities });
scaleCalc(riley);
actors.push(riley);
globalThis.foundry_utils = true;
const created = [];
const mkActor = (d, id) => {
  const its = coll((d.items || []).map((it, n) => ({ ...it, id: `${id}-i${n}`, getFlag: (_, k) => it.flags?.["lore-studio-bridge"]?.[k] })));
  const actor = { id, name: d.name, type: d.type, system: d.system, folder: d.folder, items: its,
    getTokenDocument: async (td) => ({ toObject: () => ({ actorId: id, ...td }) }),
    update: async (u) => { Object.assign(actor, { name: u.name ?? actor.name, system: u.system ?? actor.system }); log.push("update " + actor.name); },
    deleteEmbeddedDocuments: async (t, ids) => { for (const i of ids) its.splice(its.findIndex((x) => x.id === i), 1); log.push(`delete ${ids.length} items`); },
    createEmbeddedDocuments: async (t, docs) => { docs.forEach((it, n) => its.push({ ...it, id: `${id}-n${its.length + n}`, getFlag: (_, k) => it.flags?.["lore-studio-bridge"]?.[k] })); log.push(`create ${docs.length} items`); } };
  return actor;
};
globalThis.Actor = { create: async (d) => { const a = mkActor(d, "new" + created.length); created.push(a); actors.push(a); log.push(`create actor ${d.name} in ${d.folder}`); return a; } };
const ogreDoc = { toObject: () => ({ _id: "og1", name: "Ogre", type: "npc", system: { details: { cr: 2, type: { value: "giant" } }, abilities: { str: { value: 19 } },
  attributes: { ac: { flat: 11 }, hp: { max: 59, formula: "7d10+21" }, movement: { walk: 40 } }, traits: { size: "lg" } }, items: [] }) };
const packs = [{ documentName: "Actor", collection: "world.bestiary", title: "My Bestiary",
  getIndex: async () => ({ contents: [{ _id: "og1", name: "Ogre", type: "npc", system: { details: { cr: 2 } } }] }),
  getDocument: async (id) => (id === "og1" ? ogreDoc : null) }];
packs.get = (k) => packs.find((p) => p.collection === k);
const tokens = [];
const scene = { id: "s1", name: "The Cellar", navName: "", active: false, thumb: "", folder: null, grid: { size: 100 },
  view: async () => { log.push("view s1"); }, activate: async () => { scene.active = true; log.push("activate s1"); },
  createEmbeddedDocuments: async (t, docs) => { tokens.push(...docs); return docs; } };
const scenes = coll([scene]);
const mkSound = (id, name) => { const so = { id, name, playing: false, path: `music/${name}.ogg`, volume: 0.5, pausedTime: null, sound: { currentTime: 42 },
  update: async (u) => { Object.assign(so, u); log.push(`sound ${name} ${JSON.stringify(u)}`); } }; return so; };
const sound = mkSound("so1", "Rain"), sound2 = mkSound("so2", "Thunder"), sound3 = mkSound("so3", "Wind");
const pl = { id: "p1", name: "Ambience", playing: false, mode: 0, sounds: coll([sound, sound2, sound3]), playbackOrder: ["so1", "so2", "so3"],
  playSound: async (so) => { so.playing = true; so.pausedTime = null; pl.playing = true; }, stopSound: async (so) => { so.playing = false; },
  playAll: async () => { pl.playing = true; sound.playing = true; }, stopAll: async () => { pl.playing = false; for (const so of pl.sounds) so.playing = false; },
  playNext: async (_, { direction }) => { const ids = pl.playbackOrder; const cur = ids.findIndex((i) => pl.sounds.get(i).playing);
    for (const so of pl.sounds) so.playing = false; pl.sounds.get(ids[(cur + direction + ids.length) % ids.length]).playing = true; log.push(`playNext ${direction}`); },
  update: async (u) => { Object.assign(pl, u); log.push(`playlist ${JSON.stringify(u)}`); } };
const playlists = Object.defineProperty(coll([pl]), "playing", { get: () => [pl].filter((x) => x.playing) });
const journals = [];
// report the real module's version (from its module.json), unless a test asks for an older one
const { readFileSync } = await import("fs");
const realVersion = JSON.parse(readFileSync(new URL("../module.json", modulePath), "utf8")).version;
const modules = new Map([["lore-studio-bridge", { version: process.env.FAKE_MODULE_VERSION || realVersion }]]);
globalThis.game = { modules, user: { isGM: true, name: "GM" }, world: { title: "Test World" }, version: "14.369", system: { id: "dnd5e", version: "5.3.1" },
  settings: { register() {}, get: (_, k) => vals[k] }, folders: [], journal: journals, tables, actors, scenes, playlists, packs, items: worldItems };
globalThis.canvas = { scene, dimensions: { width: 2000, height: 2000 }, stage: { pivot: { x: 1000, y: 1000 } } };
globalThis.Folder = { create: async (d) => { const f = { id: "f" + game.folders.length, ...d }; game.folders.push(f); return f; } };
globalThis.JournalEntry = { create: async (d) => { const e = { ...d, pages: Object.assign([...(d.pages || [])], { map: (f) => [] }),
  getFlag: (_, k) => d.flags["lore-studio-bridge"][k] }; journals.push(e); log.push("journal " + d.name + " pages=" + d.pages.map((p) => p.type).join("+")); return e; } };
globalThis.CONST = { ...(globalThis.CONST || {}), PLAYLIST_MODES: { DISABLED: -1, SEQUENTIAL: 0, SHUFFLE: 1, SIMULTANEOUS: 2 } };
globalThis.foundry = { audio: { AudioHelper: { play: async (d, push) => { log.push(`preview ${d.src} push=${push}`); return { stop() { log.push("preview stopped"); } }; } } }, utils: { deepClone: (x) => JSON.parse(JSON.stringify(x)), randomID: () => "rnd" + Math.random().toString(36).slice(2, 10) }, applications: { apps: { FilePicker: { implementation: {
  createDirectory: async () => {}, upload: async (src, dir, file) => { log.push(`upload ${dir}/${file.name} ${file.size}b`); return { path: `${dir}/${file.name}` }; } } } } },
  documents: { collections: { Journal: { show: async (e, o) => { log.push("show " + e.name + (o.force ? " force" : "")); } } } } };
await import(modulePath);
await call("init"); await call("ready");
// report what happened when asked
setInterval(() => { try { require; } catch {} }, 100000);
process.on("SIGTERM", () => { console.log(JSON.stringify({ log, tokens, sheetOpened,
  shop: { jane: jane.system.currency, bought: jane.items.filter((i) => i.type === "loot").map((i) => [i.name, i.system.quantity, i.system.weight ?? null]), party: partySheet.system.currency, partyGot: partySheet.items.map((i) => i.name) }, sound: sound.playing, active: scene.active,
  created: created.map((a) => ({ name: a.name, items: a.items.map((i) => i.name), cr: a.system?.details?.cr })),
  riley: { scale: riley.system.scale, trip: featTrip._source.system.activities.act1.damage.parts, dice: featExploitDice._source.system.uses,
    adv: altFighter._source.system.advancement.map((a) => a.configuration.identifier) },
  mara: { max: mara.system.attributes.hp.max, value: mara.system.attributes.hp.value, override: mara._source.system.attributes.hp.max, adv: hbClass._source.system.advancement } })); process.exit(0); });
