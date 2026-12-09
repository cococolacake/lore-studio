// Lore Studio Bridge for Foundry VTT v13-v14. Plain browser APIs only (no jQuery).
// Sends chat, rolls, combat turns and scene changes to Lore Studio, and creates or updates journal
// entries that Lore Studio queues (lore pages, player recaps, handouts). From live mode it can roll tables, look up
// actors and place their tokens, switch scenes and play sounds, and build Fabricate crafting recipes. The Lore Studio link runs only in one GM browser that opts in;
// scenery.mjs (1920x1080 fit, time of day, crossfades, weather) and soundscape.mjs (scenery sounds) run for everyone.
import { registerScenerySettings, startScenery, showScenery, isScenery, sceneryInfo } from "./scenery.mjs";
import { registerSoundscapeSettings, startSoundscape } from "./soundscape.mjs";
import { fabricateHandlers } from "./fabricate.mjs";
import { shopHandlers } from "./shop.mjs";

const ID = "lore-studio-bridge";
const queue = [];
let failures = 0;
let online = false;      // false while Lore Studio is closed: nothing is sent, and connect() checks back now and then
let polling = false;
let retryTimer = null;
const RETRY_MS = 30000;

function setting(key) { return game.settings.get(ID, key); }
function active() { return game.user?.isGM && setting("enabled") && setting("token"); }
function base() { return String(setting("url") || "http://127.0.0.1:42012").replace(/\/+$/, ""); }

async function call(path, body) {
  const res = await fetch(base() + path, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", "X-Lore-Token": setting("token") },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`Lore Studio answered ${res.status}`);
  return res.json();
}

function plain(html) {
  const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
  return (doc.body.textContent || "").replace(/\s+/g, " ").trim();
}

function push(ev) {
  if (!active()) return;
  queue.push({ time: new Date().toISOString(), ...ev });
  if (queue.length > 2000) queue.splice(0, queue.length - 2000);
}

async function flush() {
  if (!active() || !online || !queue.length) return;
  const batch = queue.splice(0, 200);
  try {
    await call("/foundry/events", { events: batch });
    failures = 0;
  } catch (e) {
    queue.unshift(...batch);
    if (++failures >= 3) goOffline();
  }
}

// Lore Studio was closed (or the address or token is wrong): stop sending and check back every RETRY_MS.
// Events keep queueing meanwhile, so nothing from the session is lost.
function goOffline() {
  if (!online) return;
  online = false;
  ui.notifications?.warn("Lore Studio Bridge: lost Lore Studio. It reconnects by itself once Lore Studio is open again.");
  scheduleRetry();
}

function scheduleRetry() {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => connect(false), RETRY_MS);
}

async function connect(first) {
  if (!active() || online) return;
  try {
    await call("/foundry/hello", { world: game.world?.title, user: game.user?.name, foundry: game.version, system: `${game.system?.id} ${game.system?.version}`,
      module: game.modules?.get?.(ID)?.version || "", origin: window.location.origin });
  } catch {
    if (first) ui.notifications?.warn("Lore Studio Bridge: can't reach Lore Studio. It connects by itself once Lore Studio is open (if it never does, check the address and token in Module Settings).");
    scheduleRetry();
    return;
  }
  online = true;
  failures = 0;
  ui.notifications?.info("Lore Studio Bridge connected.");
  pollLoop();
  sendInventory();
}

async function folderFor(name) {
  let f = game.folders.find((x) => x.type === "JournalEntry" && x.name === name);
  if (!f) f = await Folder.create({ name, type: "JournalEntry", color: "#9381FF" });
  return f;
}

async function applyJournal(a) {
  const OBSERVER = CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER;
  const NONE = CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE;
  let entry = game.journal.find((j) => j.getFlag(ID, "key") === a.key);
  const page = { name: a.name, type: "text", text: { content: a.html, format: CONST.JOURNAL_ENTRY_PAGE_FORMATS.HTML } };
  if (!entry) {
    const folder = await folderFor(a.folder || "Lore Studio");
    entry = await JournalEntry.create({ name: a.name, folder: folder.id, pages: [page], ownership: { default: a.share ? OBSERVER : NONE },
      flags: { [ID]: { key: a.key } } });
  } else {
    await entry.update({ name: a.name, ownership: { default: a.share ? OBSERVER : NONE } });
    const first = entry.pages.contents[0];
    if (first) await first.update({ name: a.name, "text.content": a.html });
    else await entry.createEmbeddedDocuments("JournalEntryPage", [page]);
  }
  ui.notifications?.info(`Lore Studio: “${a.name}” is in your journal.`);
}

// ---- handouts ---------------------------------------------------------------------------
const FP = () => foundry?.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
const JournalCls = () => foundry?.documents?.collections?.Journal ?? globalThis.Journal;

async function uploadImage(dataUrl, name) {
  const blob = await (await fetch(dataUrl)).blob();
  const file = new File([blob], name || "handout.png", { type: blob.type });
  const dir = "lore-studio-handouts";
  try { await FP().createDirectory("data", dir); } catch { /* already there */ }
  const res = await FP().upload("data", dir, file, {}, { notify: false });
  return res?.path || `${dir}/${file.name}`;
}

async function applyHandout(a) {
  const OBSERVER = CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER;
  const pages = [];
  let src = "";
  if (a.image) {
    src = await uploadImage(a.image, a.image_name);
    pages.push({ name: a.name, type: "image", src, title: { show: false } });
  }
  if (a.html) pages.push({ name: a.image ? "Text" : a.name, type: "text", text: { content: a.html, format: CONST.JOURNAL_ENTRY_PAGE_FORMATS.HTML } });
  let entry = game.journal.find((j) => j.getFlag(ID, "key") === a.key);
  if (entry) {
    await entry.deleteEmbeddedDocuments("JournalEntryPage", entry.pages.map((p) => p.id));
    await entry.update({ name: a.name, ownership: { default: OBSERVER } });
    await entry.createEmbeddedDocuments("JournalEntryPage", pages);
  } else {
    const folder = await folderFor(a.folder || "Lore Studio · Handouts");
    entry = await JournalEntry.create({ name: a.name, folder: folder.id, pages, ownership: { default: OBSERVER }, flags: { [ID]: { key: a.key } } });
  }
  if (a.popup) {
    const J = JournalCls();
    if (J?.show) await J.show(entry, { force: true });
    else if (src) {
      const IP = foundry?.applications?.apps?.ImagePopout ?? globalThis.ImagePopout;
      new IP({ src, window: { title: a.name } }).shareImage();
    }
  }
  ui.notifications?.info(`Lore Studio: showed “${a.name}” to the players.`);
}

// ---- live-mode extras: tables, actors, scenes, sounds --------------------------------------
// ---- combat profile: what the combat simulator in Lore Studio needs from a character sheet (dnd5e 4+).
// Saving throws, spell slots, how many attacks the Attack action makes, and every attack, saving-throw effect and
// heal on the sheet with its to-hit or DC and its damage. Anything that can't be read is skipped, never fatal.
function combatProfile(actor) {
  const s = actor.system || {};
  const saves = {};
  for (const [k, v] of Object.entries(s.abilities || {})) {
    const sv = typeof v.save === "number" ? v.save : v.save?.value;
    if (typeof sv === "number") saves[k] = sv;
  }
  const slots = {};
  for (let i = 1; i <= 9; i++) { const sl = s.spells?.[`spell${i}`]; if (sl?.value > 0) slots[i] = (slots[i] || 0) + sl.value; }
  if (s.spells?.pact?.value > 0 && s.spells.pact.level) slots[s.spells.pact.level] = (slots[s.spells.pact.level] || 0) + s.spells.pact.value;
  const names = (actor.items || []).map((i) => String(i.name || "").toLowerCase());
  let perAction = 1;
  if (names.some((n) => /three extra attacks|extra attack \(3\)/.test(n))) perAction = 4;
  else if (names.some((n) => /two extra attacks|extra attack \(2\)/.test(n))) perAction = 3;
  // a pact blade warlock's Thirsting Blade works like Extra Attack
  else if (names.some((n) => /^extra attack|thirsting blade/.test(n))) perAction = 2;
  const attacks = [], heals = [];
  for (const item of actor.items || []) {
    try {
      const sys = item.system || {};
      if (item.type === "weapon" && sys.equipped === false) continue;
      if (item.type === "spell") {
        const lvl = sys.level || 0;
        const method = sys.method ?? sys.preparation?.mode ?? "spell";
        const prepared = sys.prepared ?? sys.preparation?.prepared;
        if (lvl > 0 && ["spell", "prepared"].includes(method) && !prepared) continue;
      }
      const uses = sys.uses?.max ? Number(sys.uses.value ?? sys.uses.max) : null;
      const level = item.type === "spell" ? (sys.level || 0) : 0;
      for (const act of sys.activities ?? []) {
        const activation = ["bonus", "reaction"].includes(act.activation?.type) ? act.activation.type : "action";
        if (activation === "reaction") continue;
        const dmg = (act.labels?.damage || []).map((d) => ({ formula: String(d.formula || ""), type: d.damageType || "" })).filter((d) => d.formula);
        const base = { name: act.name && act.name !== item.name && !/^(attack|save|heal|damage)$/i.test(act.name) ? `${item.name}: ${act.name}` : item.name,
          activation, level, uses, weapon: item.type === "weapon", spell: item.type === "spell", area: !!act.target?.template?.type };
        if (act.type === "attack" && dmg.length) {
          const hit = parseInt(String(act.labels?.toHit || "").replace(/\s/g, ""), 10);
          if (!Number.isNaN(hit)) attacks.push({ ...base, kind: "attack", to_hit: hit, damage: dmg });
        } else if (act.type === "save" && dmg.length && act.save?.dc?.value) {
          attacks.push({ ...base, kind: "save", dc: act.save.dc.value, ability: [...(act.save.ability || [])][0] || "dex",
            half: act.damage?.onSave === "half", damage: dmg });
        } else if (act.type === "heal" && dmg.length) {
          heals.push({ ...base, formula: dmg[0].formula });
        }
      }
    } catch (err) { console.warn(`${ID} | couldn't read ${item.name} for the combat simulator`, err); }
  }
  return { saves, slots, attacks_per_action: perAction, attacks: attacks.slice(0, 60), heals: heals.slice(0, 20),
    condition_immunities: [...(s.traits?.ci?.value ?? [])] };
}

const num = (v) => (v === undefined || v === null || v === "" ? null : v);

function actorSummary(actor) {
  const s = actor.system || {};
  const abil = {};
  for (const [k, v] of Object.entries(s.abilities || {})) abil[k] = { value: v.value, mod: v.mod, save: v.save?.value ?? v.save };
  const items = actor.items.contents.slice(0, 60).map((i) => ({ name: i.name, type: i.type,
    desc: plain(i.system?.description?.value || "").slice(0, 400), activation: i.system?.activities?.contents?.[0]?.activation?.type || i.system?.activation?.type || "" }));
  return {
    id: actor.id, name: actor.name, type: actor.type, img: actor.img,
    ac: num(s.attributes?.ac?.value), hp: num(s.attributes?.hp?.value), hp_max: num(s.attributes?.hp?.max),
    cr: num(s.details?.cr), xp: num(s.details?.xp?.value), alignment: s.details?.alignment || "",
    creature: [s.details?.type?.value, s.details?.type?.subtype].filter(Boolean).join(" "), size: s.traits?.size || "",
    speed: Object.entries(s.attributes?.movement || {}).filter(([k, v]) => typeof v === "number" && v > 0).map(([k, v]) => `${k} ${v}`).join(", "),
    senses: Object.entries(s.attributes?.senses || {}).filter(([k, v]) => typeof v === "number" && v > 0).map(([k, v]) => `${k} ${v}`).join(", "),
    abilities: abil, items, bio: plain(s.details?.biography?.value || "").slice(0, 800),
  };
}

function inventory() {
  const folderName = (d) => d.folder?.name || "";
  return {
    tables: game.tables.contents.map((t) => ({ id: t.id, name: t.name, folder: folderName(t), formula: t.formula })),
    actors: game.actors.contents.map((a) => ({ id: a.id, name: a.name, type: a.type, folder: folderName(a), img: a.img,
      cr: a.system?.details?.cr ?? null })),
    scenes: game.scenes.contents.map((sc) => ({ id: sc.id, name: sc.navName || sc.name, active: sc.active, viewed: canvas?.scene?.id === sc.id,
      folder: folderName(sc), thumb: sc.thumb || "", scenery: (() => { try { return isScenery(sc); } catch { return false; } })() })),
    playlists: playlistList(),
  };
}

// ---- music: playlists and their tracks, as Lore Studio's Sounds tab shows them ------------------------------
// Volumes go back and forth as slider positions (0 to 1), the same way Foundry's own playlist sliders work.
const audioHelper = () => foundry.audio?.AudioHelper ?? globalThis.AudioHelper;
const toSlider = (v) => { const H = audioHelper(); return H?.volumeToInput ? H.volumeToInput(v) : Math.pow(v, 1 / 1.5); };
const fromSlider = (v) => { const H = audioHelper(); return H?.inputToVolume ? H.inputToVolume(v) : Math.pow(v, 1.5); };
const MODES = () => CONST.PLAYLIST_MODES ?? { DISABLED: -1, SEQUENTIAL: 0, SHUFFLE: 1, SIMULTANEOUS: 2 };
const round = (x) => Math.round(Number(x || 0) * 1000) / 1000;

function playlistList() {
  return game.playlists.contents.map((pl) => ({ id: pl.id, name: pl.name, playing: pl.playing, mode: pl.mode ?? 0, folder: pl.folder?.name || "",
    sounds: pl.sounds.contents.map((so) => ({ id: so.id, name: so.name, playing: so.playing, path: so.path || "",
      volume: round(toSlider(so.volume ?? 0.5)), repeat: !!so.repeat, paused: !so.playing && so.pausedTime != null })) }));
}

function getPlaylist(id) {
  const pl = game.playlists.get(id);
  if (!pl) throw new Error("That playlist isn't in this world.");
  return pl;
}
function getSound(pl, id) {
  const so = pl.sounds.get(id);
  if (!so) throw new Error("That sound isn't in the playlist.");
  return so;
}

// the next or previous track, following the playlist's own order (shuffled or not)
async function stepPlaylist(pl, direction) {
  const M = MODES();
  if (pl.playing && (pl.mode === M.SEQUENTIAL || pl.mode === M.SHUFFLE) && pl.playNext) return pl.playNext(undefined, { direction });
  // soundboard and simultaneous playlists: stop whatever's playing and start its neighbour
  const order = (pl.playbackOrder?.length ? pl.playbackOrder : pl.sounds.contents.map((s) => s.id)).filter((id) => pl.sounds.get(id));
  if (!order.length) throw new Error("That playlist has no tracks.");
  const playing = order.filter((id) => pl.sounds.get(id).playing);
  const at = playing.length ? order.indexOf(direction < 0 ? playing[0] : playing[playing.length - 1]) : (direction < 0 ? 0 : -1);
  const next = order[(at + direction + order.length) % order.length];
  for (const id of playing) await pl.stopSound(pl.sounds.get(id));
  return pl.playSound(pl.sounds.get(next));
}

// previews play in this browser only (the GM's), never for the players
let preview = null;
function stopPreview() { try { preview?.stop?.(); } catch {} preview = null; }

let invTimer = null;
function sendInventory() {
  clearTimeout(invTimer);
  invTimer = setTimeout(() => { if (active() && online) call("/foundry/inventory", inventory()).catch(() => {}); }, 400);
}

// where a character's maximum hit points come from (dnd5e): each class level's roll, Constitution, bonuses, override
function hpDetail(actor) {
  const src = actor._source?.system?.attributes?.hp || {};
  const classes = Object.values(actor.classes || {}).map((c) => {
    const adv = c._source?.system?.advancement ?? c.system?.advancement ?? [];
    const hpAdv = (Array.isArray(adv) ? adv : Object.values(adv)).find((x) => x.type === "HitPoints");
    const denom = c.system?.hd?.denomination || c.system?.hitDice || "d8";
    return { id: c.id, name: c.name, levels: c.system?.levels ?? 0, die: Number(String(denom).replace(/\D/g, "")) || 8,
      first: !!c.system?.isOriginalClass, rolls: hpAdv?.value || {}, has_record: !!hpAdv };
  });
  return { value: num(actor.system?.attributes?.hp?.value), max: num(actor.system?.attributes?.hp?.max), override: src.max ?? null,
    bonus_overall: src.bonuses?.overall ?? "", bonus_level: src.bonuses?.level ?? "", con: num(actor.system?.abilities?.con?.mod),
    level: num(actor.system?.details?.level), classes };
}


// ---- feature scaling (dnd5e): scale values on classes and subclasses, and the formulas features use.
// Imports (5etools/Plutonium, homebrew) often leave dice and use counts as fixed numbers, or point at a scale
// value under the wrong class identifier, so they never grow with level. Lore Studio reads them all and fixes them.
const slugify = (x) => String(x || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const itemList = (actor) => actor.items?.contents ?? [...(actor.items || [])];
const advOf = (item) => { const adv = item._source?.system?.advancement ?? item.system?.advancement ?? []; return Array.isArray(adv) ? adv : Object.values(adv); };
const classIdent = (item) => item.system?.identifier || item._source?.system?.identifier || slugify(item.name);
const scaleText = (type, v) => (v == null ? "" : type === "dice" ? `${v.number ?? v.n ?? ""}d${v.faces ?? v.die ?? ""}` : String(v.value ?? ""));
function scaleValue(type, text) {
  text = String(text ?? "").trim();
  if (text === "") return null;
  if (type === "dice") { const m = text.match(/^(\d*)\s*d\s*(\d+)$/i); if (!m) throw new Error(`"${text}" isn't a die like d8 or 2d6.`); return { number: m[1] ? Number(m[1]) : null, faces: Number(m[2]) }; }
  if (type === "number" || type === "cr" || type === "distance") { const n = Number(text); if (!Number.isFinite(n)) throw new Error(`"${text}" isn't a number.`); return { value: n }; }
  return { value: text };
}
// {level: value} as text, keeping only the levels where the value changes (empty levels are shown as "")
function changesOnly(type, scale) {
  const out = {};
  let prev;
  for (const [lv, v] of Object.entries(scale || {}).sort((a, b) => a[0] - b[0])) {
    const t = scaleText(type, v).replace(/^(null|undefined|d|null?d(null|undefined)?)$/, "");
    if (t !== prev) out[lv] = t;
    prev = t;
  }
  return out;
}
const resolve = (actor, f) => { try { return f && globalThis.Roll?.replaceFormulaData ? Roll.replaceFormulaData(String(f), actor.getRollData?.() ?? {}, { missing: "0" }) : null; } catch { return null; } };
const partFormula = (p) => (p?.custom?.enabled ? p.custom.formula || "" : [p?.denomination ? `${p.number || 1}d${p.denomination}` : "", p?.bonus || ""].filter(Boolean).join(" + "));

function scalesOf(actor) {
  const out = [];
  for (const it of itemList(actor)) {
    if (it.type !== "class" && it.type !== "subclass") continue;
    const ci = classIdent(it);
    const parent = it.type === "subclass" ? itemList(actor).find((c) => c.type === "class" && classIdent(c) === (it.system?.classIdentifier || "")) : it;
    for (const a of advOf(it)) {
      if (a.type !== "ScaleValue") continue;
      const cfg = a.configuration || {};
      const id = cfg.identifier || slugify(a.title);
      const cur = actor.system?.scale?.[ci]?.[id];
      out.push({ item: it.id, item_name: it.name, item_type: it.type, class_identifier: ci, levels: parent?.system?.levels ?? null,
        adv_id: a._id, title: a.title || id, identifier: id, type: cfg.type || "string",
        scale: changesOnly(cfg.type, cfg.scale), ref: `@scale.${ci}.${id}`,
        current: cur == null ? "" : String(cur.formula ?? cur.value ?? (typeof cur === "object" ? "" : cur)).replace(/^(null|undefined)$/, "") });
    }
  }
  return out;
}

function formulasOf(actor, it) {
  const src = it._source?.system || it.system || {};
  const out = [];
  const add = (key, label, formula) => out.push({ key, label, formula: String(formula ?? ""), resolved: resolve(actor, formula) });
  for (const [aid, act] of Object.entries(src.activities || {})) {
    const nm = act.name || (act.type ? act.type[0].toUpperCase() + act.type.slice(1) : "Activity");
    (act.damage?.parts || []).forEach((p, i) => add(`act:${aid}:damage:${i}`, `${nm}: damage`, partFormula(p)));
    if (act.healing && (act.healing.denomination || act.healing.bonus || act.healing.custom?.formula)) add(`act:${aid}:healing`, `${nm}: healing`, partFormula(act.healing));
    if (act.roll?.formula) add(`act:${aid}:roll`, `${nm}: roll`, act.roll.formula);
    if (act.uses?.max) add(`act:${aid}:uses`, `${nm}: uses`, act.uses.max);
  }
  if (Array.isArray(src.damage?.parts)) src.damage.parts.forEach((p, i) => add(`dmg:${i}`, "Damage", Array.isArray(p) ? p[0] : p?.formula));
  if (typeof src.formula === "string" && src.formula) add("formula", "Other formula", src.formula);
  return out;
}

function featuresOf(actor) {
  const out = [];
  for (const it of itemList(actor)) {
    if (["class", "subclass", "background", "race"].includes(it.type)) continue;
    const src = it._source?.system || it.system || {};
    const formulas = formulasOf(actor, it);
    const usesMax = String(src.uses?.max ?? "");
    const isFeat = it.type === "feat";
    if (!isFeat && !formulas.some((f) => f.formula.includes("@scale")) && !usesMax.includes("@scale")) continue;
    const period = Array.isArray(src.uses?.recovery) ? src.uses.recovery[0]?.period || "" : src.uses?.per || "";
    out.push({ id: it.id, name: it.name, type: it.type, img: it.img || "", desc: plain(src.description?.value || "").slice(0, 3000), uses_max: usesMax, uses_period: period,
      uses_now: it.system?.uses?.value ?? null, uses_total: it.system?.uses?.max ?? null, formulas });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

const handlers = {
  ...fabricateHandlers,
  ...shopHandlers,
  async roll_table(a) {
    const t = game.tables.get(a.id) || game.tables.getName(a.name);
    if (!t) throw new Error("That roll table isn't in this world.");
    const draw = await t.draw({ displayChat: a.chat !== false, rollMode: a.private ? "gmroll" : undefined });
    return { table: t.name, total: draw.roll?.total, results: draw.results.map((r) => plain(r.description || r.text || r.name || (r.getChatText?.() ?? ""))) };
  },
  async actor(a) {
    const actor = game.actors.get(a.id) || game.actors.getName(a.name);
    if (!actor) throw new Error("That actor isn't in this world.");
    return actorSummary(actor);
  },
  async open_sheet(a) {
    const actor = game.actors.get(a.id);
    if (!actor) throw new Error("That actor isn't in this world.");
    actor.sheet.render(true);
    return true;
  },
  async place_actor(a) {
    const actor = game.actors.get(a.id);
    if (!actor) throw new Error("That actor isn't in this world.");
    if (!canvas?.scene) throw new Error("No scene is open in Foundry.");
    const grid = canvas.scene.grid?.size || 100;
    const cx = canvas.stage?.pivot?.x ?? canvas.dimensions.width / 2, cy = canvas.stage?.pivot?.y ?? canvas.dimensions.height / 2;
    const docs = [];
    const n = Math.max(1, Math.min(20, Number(a.count) || 1));
    for (let i = 0; i < n; i++) {
      const col = i % 5, row = Math.floor(i / 5);
      const td = await actor.getTokenDocument({ x: cx + (col - 2) * grid, y: cy + row * grid, hidden: !!a.hidden });
      docs.push(td.toObject());
    }
    await canvas.scene.createEmbeddedDocuments("Token", docs);
    return { placed: n, scene: canvas.scene.name };
  },
  async scene(a) {
    const sc = game.scenes.get(a.id);
    if (!sc) throw new Error("That scene isn't in this world.");
    if (a.mode === "activate") await sc.activate(); else await sc.view();
    return { name: sc.name };
  },
  async scenery(a) { return showScenery(a.id); },
  // the answers carry the playlists as they are now, so Lore Studio can show them straight away
  async playlist(a) {
    const pl = getPlaylist(a.id);
    if (a.sound) {
      const so = getSound(pl, a.sound);
      if (a.action === "stop") await pl.stopSound(so);
      else if (a.action === "pause") await so.update({ playing: false, pausedTime: so.sound?.currentTime ?? so.pausedTime ?? null });
      else await pl.playSound(so);
    } else if (a.action === "stop") await pl.stopAll();
    else await pl.playAll();
    return { playlists: playlistList() };
  },
  async playlist_step(a) {
    await stepPlaylist(getPlaylist(a.id), a.direction < 0 ? -1 : 1);
    return { playlists: playlistList() };
  },
  async playlist_mode(a) {
    const M = MODES();
    const mode = Number(a.mode);
    if (!Object.values(M).includes(mode)) throw new Error("That isn't a playlist mode Foundry knows.");
    await getPlaylist(a.id).update({ mode });
    return { playlists: playlistList() };
  },
  async sound_volume(a) {
    const so = getSound(getPlaylist(a.id), a.sound);
    await so.update({ volume: fromSlider(Math.max(0, Math.min(1, Number(a.volume) || 0))) });
    return { playlists: playlistList() };
  },
  async preview_sound(a) {
    stopPreview();
    if (a.stop) return { previewing: false };
    const so = getSound(getPlaylist(a.id), a.sound);
    const volume = fromSlider(Number(a.volume ?? toSlider(so.volume ?? 0.5)));
    preview = await audioHelper().play({ src: so.path, volume, loop: false }, false);   // false: this browser only
    return { previewing: true };
  },
  async stop_all_sounds() {
    for (const pl of game.playlists.playing) await pl.stopAll();
    return { playlists: playlistList() };
  },
  async inventory() { return inventory(); },

  // ---- party page: a player character's sheet, read live
  async character(a) {
    const actor = game.actors.get(a.id) || game.actors.getName(a.name);
    if (!actor) throw new Error("That character isn't in this world.");
    const s = actor.system || {};
    const classes = Object.values(actor.classes || {}).map((c) => `${c.name} ${c.system?.levels ?? ""}`.trim());
    const ab = {};
    for (const [k, v] of Object.entries(s.abilities || {})) ab[k] = { value: num(v.value), mod: num(v.mod) };
    const num2 = (v) => (typeof v === "number" ? v : null);
    return {
      id: actor.id, name: actor.name, type: actor.type, img: actor.img,
      level: num2(s.details?.level), classes: classes.join(" / "),
      race: actor.system?.details?.race?.name || s.details?.race || actor.items?.find?.((i) => i.type === "race")?.name || "",
      background: actor.items?.find?.((i) => i.type === "background")?.name || s.details?.background || "",
      hp: num(s.attributes?.hp?.value), hp_max: num(s.attributes?.hp?.max), ac: num(s.attributes?.ac?.value),
      speed: num2(s.attributes?.movement?.walk), passive: num2(s.skills?.prc?.passive), spell_dc: num2(s.attributes?.spell?.dc ?? s.attributes?.spelldc),
      abilities: ab, hp_detail: hpDetail(actor), ...combatProfile(actor),
    };
  },
  // fix broken level-ups: correct each level's hit points, the bonuses, or set an exact maximum
  // fix broken level-ups: correct each level's hit points, the bonuses, or set an exact maximum.
  // Saves what was there first, and puts it all back if the result would be 0 max HP.
  async character_fix(a) {
    const actor = game.actors.get(a.id);
    if (!actor) throw new Error("That character isn't in this world.");
    const clone = (x) => (x === undefined ? undefined : foundry.utils.deepClone(x));
    const hpSrc = actor._source?.system?.attributes?.hp || {};
    const backup = { override: hpSrc.max ?? null, bonus_overall: hpSrc.bonuses?.overall ?? "", bonus_level: hpSrc.bonuses?.level ?? "",
      value: hpSrc.value ?? null, max_before: num(actor.system?.attributes?.hp?.max), class_hp: {} };
    const advList = (item) => {
      const adv = clone(item._source?.system?.advancement ?? item.system?.advancement ?? []);
      return { adv, list: Array.isArray(adv) ? adv : Object.values(adv) };
    };
    for (const itemId of Object.keys(a.class_hp || {})) {
      const item = actor.items.get(itemId);
      if (!item) continue;
      const hpAdv = advList(item).list.find((x) => x.type === "HitPoints");
      backup.class_hp[itemId] = hpAdv ? clone(hpAdv.value || {}) : null;
    }
    const apply = async (c) => {
      const upd = {};
      if ("override" in c) upd["system.attributes.hp.max"] = c.override === null || c.override === "" ? null : Number(c.override);
      if ("bonus_overall" in c) upd["system.attributes.hp.bonuses.overall"] = String(c.bonus_overall ?? "");
      if ("bonus_level" in c) upd["system.attributes.hp.bonuses.level"] = String(c.bonus_level ?? "");
      if ("value" in c && c.value !== null && c.value !== "") upd["system.attributes.hp.value"] = Number(c.value);
      if (Object.keys(upd).length) await actor.update(upd);
      for (const [itemId, levels] of Object.entries(c.class_hp || {})) {
        const item = actor.items.get(itemId);
        if (!item) continue;
        const { adv, list } = advList(item);
        let hpAdv = list.find((x) => x.type === "HitPoints");
        if (levels === null) {                               // undo: take away a record Lore Studio added
          if (!hpAdv) continue;
          const keep = list.filter((x) => x !== hpAdv);
          await item.update({ "system.advancement": Array.isArray(adv) ? keep : Object.fromEntries(keep.map((x) => [x._id, x])) });
          continue;
        }
        if (!hpAdv) {                                         // homebrew classes often have no hit point record: add one
          hpAdv = { _id: foundry.utils.randomID?.() ?? `lshp${Date.now()}`, type: "HitPoints", configuration: {}, value: {} };
          if (Array.isArray(adv)) adv.push(hpAdv); else adv[hpAdv._id] = hpAdv;
        }
        hpAdv.value = c.replace ? { ...levels } : { ...(hpAdv.value || {}), ...levels };
        await item.update({ "system.advancement": adv });
      }
    };
    await apply(a);
    const maxNow = Number(actor.system?.attributes?.hp?.max) || 0;
    if (maxNow <= 0) {
      await apply({ ...backup, replace: true });
      throw new Error(`That would have left ${actor.name} with 0 max HP, so nothing was changed. Use "Set max HP exactly" instead.`);
    }
    // keep current HP sensible: never above the new max, and filled up if it was empty because max was 0
    const cur = Number(actor.system?.attributes?.hp?.value) || 0;
    if (cur > maxNow || (cur === 0 && !(backup.max_before > 0)) || a.fill) await actor.update({ "system.attributes.hp.value": maxNow });
    const sheet = await handlers.character({ id: actor.id });
    return { ...sheet, backup };
  },


  // ---- party page: scale values and feature formulas
  async character_features(a) {
    const actor = game.actors.get(a.id);
    if (!actor) throw new Error("That character isn't in this world.");
    return { id: actor.id, name: actor.name, system: game.system?.version || "", level: num(actor.system?.details?.level),
      classes: itemList(actor).filter((i) => i.type === "class" || i.type === "subclass").map((i) => ({ id: i.id, name: i.name, type: i.type, identifier: classIdent(i),
        levels: i.system?.levels ?? null, class_identifier: i.system?.classIdentifier || "" })),
      scales: scalesOf(actor), features: featuresOf(actor) };
  },
  // changes: [{op: "uses"|"formula"|"scale"|"scale_delete"|"restore", item, ...}]. Every path written is backed up first.
  async character_features_fix(a) {
    const actor = game.actors.get(a.id);
    if (!actor) throw new Error("That character isn't in this world.");
    const clone = (x) => (x === undefined ? null : foundry.utils.deepClone(x));
    const get = (obj, path) => path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);
    const backup = [];
    const updates = new Map();                       // item id -> {path: value}
    const set = (item, path, value) => {
      if (!backup.some((b) => b.item === item.id && b.path === path)) backup.push({ op: "restore", item: item.id, path, value: clone(get(item._source, path)) });
      const u = updates.get(item.id) || {}; u[path] = value; updates.set(item.id, u);
    };
    const pending = (item, path) => (updates.get(item.id) || {})[path] ?? clone(get(item._source, path));
    for (const c of a.changes || []) {
      const item = actor.items.get(c.item);
      if (!item) throw new Error("A feature or class in that fix isn't on the sheet any more. Read it again and retry.");
      const src = item._source?.system || {};
      if (c.op === "restore") {
        const u = updates.get(item.id) || {};
        const cur = get(item._source, c.path);
        if (c.value && typeof c.value === "object" && !Array.isArray(c.value) && cur && typeof cur === "object" && !Array.isArray(cur))
          for (const k of Object.keys(cur)) if (!(k in c.value)) u[`${c.path}.-=${k}`] = null;
        u[c.path] = c.value; updates.set(item.id, u);
      } else if (c.op === "uses") {
        set(item, "system.uses.max", String(c.max ?? ""));
        if ("period" in c) {
          if (Array.isArray(src.uses?.recovery)) set(item, "system.uses.recovery", c.period ? [{ period: c.period, type: "recoverAll" }] : []);
          else set(item, "system.uses.per", c.period || null);
        }
      } else if (c.op === "formula") {
        const f = String(c.formula ?? "").trim();
        const m = String(c.key || "").match(/^act:([^:]+):(damage|healing|roll|uses)(?::(\d+))?$/);
        if (m) {
          const [, aid, what, idx] = m;
          const base = `system.activities.${aid}`;
          if (!src.activities?.[aid]) throw new Error(`${item.name} doesn't have that activity any more.`);
          if (what === "damage") {
            const parts = pending(item, `${base}.damage.parts`) || [];
            if (!parts[idx]) throw new Error(`${item.name} doesn't have that damage part any more.`);
            parts[idx] = { ...parts[idx], custom: { enabled: true, formula: f } };
            set(item, `${base}.damage.parts`, parts);
          } else if (what === "healing") set(item, `${base}.healing`, { ...(pending(item, `${base}.healing`) || {}), custom: { enabled: true, formula: f } });
          else if (what === "roll") set(item, `${base}.roll.formula`, f);
          else set(item, `${base}.uses.max`, f);
        } else if (/^dmg:\d+$/.test(c.key)) {
          const parts = pending(item, "system.damage.parts") || [];
          const i = Number(c.key.slice(4));
          parts[i] = Array.isArray(parts[i]) ? [f, parts[i][1] ?? ""] : { ...(parts[i] || {}), formula: f };
          set(item, "system.damage.parts", parts);
        } else if (c.key === "formula") set(item, "system.formula", f);
        else throw new Error("Unknown formula.");
      } else if (c.op === "scale" || c.op === "scale_delete") {
        let adv = pending(item, "system.advancement") ?? [];
        const isArr = Array.isArray(adv);
        const list = isArr ? adv : Object.values(adv);
        let entry = list.find((x) => x._id === c.adv_id);
        if (c.op === "scale_delete") {
          if (!entry) continue;
          if (isArr) adv = adv.filter((x) => x !== entry); else delete adv[entry._id];
        } else {
          const s2 = c.scale || {};
          const type = s2.type || entry?.configuration?.type || "number";
          const id = slugify(s2.identifier || s2.title);
          if (!id) throw new Error("Give the scale value a name.");
          const scale = {};
          for (const [lv, text] of Object.entries(s2.scale || {})) { const v = scaleValue(type, text); if (v && Number(lv) >= 1 && Number(lv) <= 20) scale[String(Number(lv))] = v; }
          if (!Object.keys(scale).length) throw new Error("Fill in the value for at least one level.");
          // Write every level from the first value to 20, carrying values forward. Foundry/dnd5e can merge this with the
          // levels already stored, so a level left out (from an old version of the scale) could otherwise survive empty.
          const first = Math.min(...Object.keys(scale).map(Number));
          let carry = null;
          for (let lv = first; lv <= 20; lv++) { if (scale[String(lv)]) carry = scale[String(lv)]; else scale[String(lv)] = carry; }
          const old = entry?.configuration?.scale || {};
          for (const lv of Object.keys(old)) if (Number(lv) < first && !isArr) adv[`${entry._id}`].configuration.scale[`-=${lv}`] = null;
          if (!entry) { entry = { _id: foundry.utils.randomID?.() ?? `lssv${Date.now()}`, type: "ScaleValue", configuration: {} }; if (isArr) adv.push(entry); else adv[entry._id] = entry; }
          entry.title = s2.title || entry.title || id;
          entry.configuration = { ...(entry.configuration || {}), identifier: id, type, scale };
        }
        set(item, "system.advancement", adv);
      } else throw new Error(`Unknown change "${c.op}".`);
    }
    // check formulas still make sense before writing (only where Foundry can tell us)
    for (const u of updates.values()) {
      for (const [path, v] of Object.entries(u)) {
        const fs = typeof v === "string" && /(max|formula)$/.test(path) ? [v] : [];
        for (const f of fs) {
          const r = resolve(actor, f);
          if (f && r != null && globalThis.Roll?.validate && !Roll.validate(r)) throw new Error(`"${f}" isn't a formula Foundry can roll.`);
        }
      }
    }
    for (const [itemId, u] of updates) await actor.items.get(itemId).update(u);
    const out = await handlers.character_features({ id: actor.id });
    return { ...out, backup };
  },

  // ---- monster maker: read and write creatures
  async actor_data(a) {
    const actor = game.actors.get(a.id) || game.actors.getName(a.name);
    if (!actor) throw new Error("That actor isn't in this world.");
    return actor.toObject();
  },
  async actor_packs() {
    const out = [];
    for (const pack of game.packs.filter((p) => p.documentName === "Actor")) {
      const index = await pack.getIndex({ fields: ["system.details.cr", "type"] });
      out.push({ pack: pack.collection, title: pack.title, entries: index.contents
        .filter((e) => !e.type || e.type === "npc")
        .map((e) => ({ id: e._id, name: e.name, cr: e.system?.details?.cr ?? null })) });
    }
    return out;
  },
  async pack_actor(a) {
    const pack = game.packs.get(a.pack);
    if (!pack) throw new Error("That compendium isn't in this world.");
    const doc = await pack.getDocument(a.id);
    if (!doc) throw new Error("That creature isn't in the compendium.");
    return doc.toObject();
  },
  async actor_save(a) {
    const { items = [], ...data } = a.data || {};
    let actor = a.id ? game.actors.get(a.id) : null;
    if (!actor) {
      let folder = game.folders.find((f) => f.type === "Actor" && f.name === "Lore Studio");
      if (!folder) folder = await Folder.create({ name: "Lore Studio", type: "Actor", color: "#9381FF" });
      actor = await Actor.create({ ...data, items, folder: folder?.id });
      return { id: actor.id, name: actor.name, created: true };
    }
    await actor.update(data);
    // Only the features Lore Studio made are touched; anything added in Foundry stays. One whose name and text
    // didn't change (same print) is left as it is, so changes made to it in Foundry survive the update.
    const fresh = [...items];
    const stale = [];
    for (const old of actor.items.filter((i) => i.getFlag?.(ID, "fromStudio"))) {
      const print = old.getFlag(ID, "print");
      const at = print ? fresh.findIndex((i) => i.flags?.[ID]?.print === print) : -1;
      if (at >= 0) fresh.splice(at, 1);
      else stale.push(old.id);
    }
    if (stale.length) await actor.deleteEmbeddedDocuments("Item", stale);
    if (fresh.length) await actor.createEmbeddedDocuments("Item", fresh);
    return { id: actor.id, name: actor.name, created: false };
  },
};

async function handle(a) {
  if (a.type === "journal") return applyJournal(a);
  if (a.type === "handout") return applyHandout(a);
  const fn = handlers[a.type];
  if (!fn) {
    if (a.rid) await call("/foundry/result", { rid: a.rid, ok: false, error: "This version of the Lore Studio Bridge module can't do that. Update it, then reload Foundry." }).catch(() => {});
    return;
  }
  try {
    const data = await fn(a);
    if (a.rid) await call("/foundry/result", { rid: a.rid, ok: true, data });
  } catch (e) {
    console.error("Lore Studio Bridge:", e);
    if (a.rid) await call("/foundry/result", { rid: a.rid, ok: false, error: String(e.message || e) }).catch(() => {});
  }
}

// Long polling: Lore Studio holds the request open until it has something for Foundry, so actions arrive at once.
async function pollLoop() {
  if (polling) return;
  polling = true;
  while (active() && online) {
    try {
      const r = await call("/foundry/outbox?wait=15");
      for (const a of r.actions || []) {
        try { await handle(a); } catch (e) { console.error("Lore Studio Bridge:", e); }
      }
    } catch (e) {
      if (e instanceof TypeError) { goOffline(); break; }   // fetch() throws TypeError when nothing answers
      await new Promise((res) => setTimeout(res, 5000));
    }
  }
  polling = false;
}

Hooks.once("init", () => {
  try { registerScenerySettings(); } catch (e) { console.error("Lore Studio Bridge: scenery settings", e); }
  try { registerSoundscapeSettings(); } catch (e) { console.error("Lore Studio Bridge: scenery sounds settings", e); }
  game.settings.register(ID, "enabled", { name: "LORESTUDIO.enabled", hint: "LORESTUDIO.enabledHint", scope: "client", config: true, requiresReload: true, type: Boolean, default: false });
  game.settings.register(ID, "url", { name: "LORESTUDIO.url", hint: "LORESTUDIO.urlHint", scope: "client", config: true, requiresReload: true, type: String, default: "http://127.0.0.1:42012" });
  game.settings.register(ID, "token", { name: "LORESTUDIO.token", hint: "LORESTUDIO.tokenHint", scope: "client", config: true, requiresReload: true, type: String, default: "" });
});

Hooks.once("ready", async () => {
  try { startScenery((ev) => push({ type: "scene", ...ev })); } catch (e) { console.error("Lore Studio Bridge: scenery", e); }   // runs for everyone, with or without Lore Studio
  try { startSoundscape(); } catch (e) { console.error("Lore Studio Bridge: scenery sounds", e); }
  if (!active()) return;
  setInterval(flush, 3000);
  await connect(true);
  if (canvas?.scene) push(sceneEvent(canvas.scene));
});

Hooks.on("createChatMessage", (message) => {
  const speaker = message.alias || message.speaker?.alias || message.author?.name || "";
  const author = message.author?.name || "";
  const whisper = (message.whisper || []).length > 0;
  if (message.isRoll && message.rolls?.length) {
    push({ type: "roll", speaker, author, whisper, flavor: plain(message.flavor).slice(0, 200),
      rolls: message.rolls.map((r) => ({ formula: r.formula, total: r.total })) });
  } else {
    const text = plain(message.content);
    if (text) push({ type: "chat", speaker, author, whisper, text: text.slice(0, 600) });
  }
});

Hooks.on("combatStart", (combat) => push({ type: "combat", round: combat.round, turn: combat.turn, combatant: combat.combatant?.name || "Combat starts" }));
// combatRound / combatTurn fire before the update is applied, so read the new values from the update data.
function turnEvent(combat, update) {
  const round = update?.round ?? combat.round;
  const turn = update?.turn ?? combat.turn;
  push({ type: "combat", round, turn, combatant: combat.turns?.[turn]?.name || "" });
}
Hooks.on("combatRound", turnEvent);
Hooks.on("combatTurn", turnEvent);
function sceneEvent(sc) {
  let info = {};
  try { info = sceneryInfo(); } catch {}
  return { type: "scene", scene: sc.navName || sc.name, ...info };
}
Hooks.on("canvasReady", (c) => { if (c?.scene) push(sceneEvent(c.scene)); });

// keep Lore Studio's list of tables, actors, scenes and playlists current
for (const doc of ["RollTable", "Actor", "Scene", "Playlist", "PlaylistSound"]) {
  for (const verb of ["create", "update", "delete"]) Hooks.on(`${verb}${doc}`, () => sendInventory());
}
Hooks.on("canvasReady", () => sendInventory());
