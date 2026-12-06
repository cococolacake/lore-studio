// Foundry cues: a :::cue block's lines <-> actions, finding what each points at in Foundry, and running them.
//
//    :::cue Enter the Rusty Anchor
//    scene: The Tavern #a1b2
//    play: Tavern Night #c3d4
//    stop: Rain
//    place: Goblin x3
//    stop all
//    :::
//
// The #id is Foundry's own, so a cue still finds its scene or playlist after you rename it there.
import { api } from "./api.js";

// what a line does: [label on the button, which list of Foundry's inventory it picks from]
export const CUE_VERBS = { scene: ["Go to", "scenes"], play: ["Play", "playlists"], stop: ["Stop", "playlists"], roll: ["Roll", "tables"], place: ["Place", "actors"] };
const norm = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** A cue's lines as steps. A line that isn't a step is kept as {raw}, so writing the steps back never drops what you typed. */
export function parseCue(body) {
  const out = [];
  for (const ln of (body || "").split("\n")) {
    if (/^\s*stop all\s*$/i.test(ln)) { out.push({ do: "stopall" }); continue; }
    const m = ln.match(/^\s*(scene|play|stop|roll|place)\s*:\s*(.*?)(?:\s+#(\S+))?\s*$/i);
    if (!m || !m[2]) { if (ln.trim()) out.push({ raw: ln }); continue; }
    const a = { do: m[1].toLowerCase(), name: m[2], id: m[3] || "" };
    if (a.do === "place") {
      const n = a.name.match(/^(.*\S)\s+x(\d+)$/);      // only tokens come in numbers: "Level x2" is a scene's name
      Object.assign(a, { name: n ? n[1] : a.name, count: n ? Math.max(1, Number(n[2])) : 1 });
    }
    out.push(a);
  }
  return out;
}

export function dumpCue(actions) {
  return actions.filter((a) => a.raw || a.do === "stopall" || a.name).map((a) => a.raw ?? (a.do === "stopall" ? "stop all"
    : `${a.do}: ${a.name.replace(/\s+/g, " ").trim()}${a.do === "place" && a.count > 1 ? ` x${a.count}` : ""}${a.id ? ` #${a.id}` : ""}`)).join("\n");
}

/** Everything a line could point at: for sounds, whole playlists and then single tracks. Each is {id, name, playlist?}. */
export function choices(inv, verb) {
  const list = inv?.[CUE_VERBS[verb][1]] || [];
  if (verb !== "play" && verb !== "stop") return list.map((x) => ({ id: x.id, name: x.name }));
  return [...list.map((pl) => ({ id: pl.id, name: pl.name })), ...list.flatMap((pl) => pl.sounds.map((so) => ({ id: so.id, name: so.name, playlist: pl.id })))];
}

/** What a line points at now: by its id, else by its name. null when Foundry has neither. */
export function resolve(inv, a) {
  const all = choices(inv, a.do);
  // a name typed by hand can end in "#2" itself, which reads as an id
  const names = [a.name, a.id ? `${a.name} #${a.id}` : a.name].map(norm);
  return (a.id && all.find((x) => x.id === a.id)) || all.find((x) => names.includes(norm(x.name))) || null;
}

/** Run every line that can run. Returns the names it couldn't find, so one missing sound doesn't stop the rest. */
export async function runCue(inv, actions) {
  const missing = [];
  for (const a of actions.filter((x) => !x.raw)) {
    const t = a.do === "stopall" ? {} : resolve(inv, a);
    if (!t) { missing.push(a.name); continue; }
    if (a.do === "stopall") await api.foundry_stop_sounds();
    else if (a.do === "scene") await ((inv.scenes.find((s) => s.id === t.id) || {}).scenery ? api.foundry_scenery(t.id) : api.foundry_scene(t.id, "activate"));
    else if (a.do === "play" || a.do === "stop") await api.foundry_playlist(t.playlist || t.id, t.playlist ? t.id : null, a.do);
    else if (a.do === "roll") await api.foundry_roll_table(t.id);
    else if (a.do === "place") await api.foundry_place(t.id, a.count || 1, true);
  }
  return missing;
}
