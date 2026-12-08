// The rail's layout (Settings > Appearance > Sidebar): which group each page sits in, their order, and what's hidden.
// No DOM here, so the tests can run it.

export const GROUPS = [
  ["play", "Play", ["home", "live", "sessions", "party"]],
  ["world", "World", ["lore", "maps", "calendar", "timeline"]],
  ["tools", "Tools", ["monsters", "boards", "threads", "clocks", "handouts", "graph", "chat"]],
];

export const BUTTONS = [["search", "Search"], ["refresh", "Refresh"], ["themes", "Themes"], ["mode", "Light/Dark"]];

/** The saved layout over the defaults, as [[group id, label, [page ids]]]. A page the save doesn't know
 *  (added in a later version) goes back to its default group, after the default neighbour before it. */
export function railLayout(saved = {}) {
  const known = new Set(GROUPS.flatMap(([, , ids]) => ids));
  const placed = new Set();
  const out = GROUPS.map(([id, label]) => {
    const ids = (saved.groups?.[id] || []).filter((p) => known.has(p) && !placed.has(p));
    ids.forEach((p) => placed.add(p));
    return [id, label, ids];
  });
  GROUPS.forEach(([, , ids], g) => ids.forEach((p, i) => {
    if (placed.has(p)) return;
    const list = out[g][2];
    const prev = ids.slice(0, i).reverse().find((q) => list.includes(q));
    list.splice(prev ? list.indexOf(prev) + 1 : 0, 0, p);
    placed.add(p);
  }));
  return out;
}

/** What the rail shows: [[label, [page ids]]], without hidden pages, without Chat while AI is off, and without emptied groups. */
export function railGroups(saved = {}, aiOff = false) {
  return railLayout(saved)
    .map(([, label, ids]) => [label, ids.filter((id) => !saved.hidden?.includes(id) && !(id === "chat" && aiOff))])
    .filter(([, ids]) => ids.length);
}
