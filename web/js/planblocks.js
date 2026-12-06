// Session plans as blocks: plan.md text <-> scenes of blocks, for the block editor. No DOM in here, so tests can run it.
// The text stays the saved form. What the editor doesn't know stays as it was written: a fence it has no
// form for keeps its name and body, and everything else is a text block.

const FENCE = /^:::\s*(\w+)\s*(.*)$/;
const IMAGE = /^!\[([^\]]*)\]\(((?:images\/|\/c\/|https?:\/\/)[^)\s]+)\)$/;
const HEADING = /^##\s+(.*?)\s*(?:\{([^}]*)\})?\s*$/;

function fenceEnd(lines, i) {
  let depth = 1;
  for (let j = i + 1; j < lines.length; j++) {
    if (/^:::\s*\w/.test(lines[j])) depth++;
    else if (/^:::\s*$/.test(lines[j]) && --depth === 0) return j;
  }
  return lines.length;
}

function parseColumns(body) {
  const cols = [];
  let loose = [];
  const flush = () => {
    if (loose.some((x) => x.trim())) cols.push({ title: "", blocks: parseBlocks(loose.join("\n")) });
    loose = [];
  };
  for (let i = 0; i < body.length; i++) {
    const m = body[i].match(FENCE);
    const j = m ? fenceEnd(body, i) : i;
    if (m && m[1].toLowerCase() === "col") {
      flush();
      cols.push({ title: m[2].trim(), blocks: parseBlocks(body.slice(i + 1, j).join("\n")) });
    } else loose.push(...body.slice(i, j + 1));
    i = j;
  }
  flush();
  return cols;
}

/** Markdown inside a scene -> [{type, ...}]. Types: text, image, columns, and one per ::: fence (read, note, pc...). */
export function parseBlocks(src) {
  const lines = (src || "").replace(/\r\n/g, "\n").split("\n");
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const m = lines[i].match(FENCE);
    if (m) {
      const j = fenceEnd(lines, i), type = m[1].toLowerCase(), body = lines.slice(i + 1, j);
      out.push(type === "columns" ? { type, cols: parseColumns(body) } : { type, arg: m[2].trim(), body: body.join("\n") });
      i = j;
      continue;
    }
    let j = i;
    if (lines[i].startsWith("```")) {
      // a code block is one piece, blank lines and all
      do j++; while (j < lines.length - 1 && !lines[j].startsWith("```"));
    } else while (j + 1 < lines.length && lines[j + 1].trim() && !FENCE.test(lines[j + 1]) && !lines[j + 1].startsWith("```")) j++;
    const img = j === i && lines[i].trim().match(IMAGE);
    out.push(img ? { type: "image", alt: img[1], src: img[2] } : { type: "text", body: lines.slice(i, j + 1).join("\n") });
    i = j;
  }
  return out;
}

function dumpBlock(b) {
  if (b.type === "text") return b.body.replace(/^\n+|\s+$/g, "");
  if (b.type === "image") return `![${b.alt.replace(/[[\]\n]/g, " ")}](${b.src})`;
  if (b.type === "columns") {
    return [":::columns", ...b.cols.map((c) => [`:::col${c.title.trim() ? " " + c.title.trim() : ""}`, dumpBlocks(c.blocks), ":::"].filter(Boolean).join("\n")), ":::"].join("\n");
  }
  const body = b.body.replace(/\s+$/, "");
  return [`:::${b.type}${b.arg.trim() ? " " + b.arg.trim() : ""}`, body, ":::"].filter((x, k) => k !== 1 || x).join("\n");
}

export function dumpBlocks(blocks) {
  return blocks.map(dumpBlock).filter(Boolean).join("\n\n");
}

/** plan.md -> {front, scenes}. front is the raw frontmatter; a scene is {title, attrs, blocks}, with title null for
 *  anything written before the first "## " heading. */
export function parsePlan(text) {
  text = (text || "").replace(/\r\n/g, "\n");
  const fm = text.match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/);
  const front = fm ? fm[1] : "";
  const scenes = [];
  let cur = null;
  for (const ln of (fm ? text.slice(fm[0].length) : text).split("\n")) {
    const m = ln.startsWith("## ") && ln.match(HEADING);
    if (m) scenes.push(cur = { title: m[1].trim(), attrs: (m[2] || "").trim(), lines: [] });
    else if (cur) cur.lines.push(ln);
    else if (ln.trim()) scenes.push(cur = { title: null, attrs: "", lines: [ln] });
  }
  return { front, hasFront: !!fm, scenes: scenes.map(({ lines, ...s }) => ({ ...s, blocks: parseBlocks(lines.join("\n")) })) };
}

/** A lore page's body as one run of blocks, in the shape parsePlan gives: headings stay text, since a page has no scenes. */
export function parsePage(text) {
  // a lore page's pictures are plain Markdown lines; only plans have a picture block
  const blocks = parseBlocks(text).map((b) => (b.type === "image" ? { type: "text", arg: "", body: dumpBlocks([b]) } : b));
  return { front: "", hasFront: false, scenes: [{ title: null, attrs: "", blocks }] };
}

export function dumpPlan(doc) {
  const parts = doc.scenes.map((s) => {
    const head = s.title == null ? "" : `## ${s.title.replace(/\s+/g, " ").trim() || "Untitled"}${s.attrs ? ` {${s.attrs}}` : ""}`;
    return [head, dumpBlocks(s.blocks)].filter(Boolean).join("\n");
  }).filter(Boolean);
  const front = doc.hasFront || doc.front.trim() ? `---\n${doc.front}\n---\n\n` : "";
  return front + parts.join("\n\n") + "\n";
}

// ---- frontmatter fields (title, eyebrow, lede): edited a line at a time so other keys stay untouched ----------

const PLAIN = /^[\p{L}\p{N}_\- .'’/()&,!?]+$/u;

export function frontGet(front, key) {
  const m = front.match(new RegExp(`^${key}:[ \\t]*(.*)$`, "m"));
  if (!m) return "";
  const raw = m[1].trim();
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
    try { return JSON.parse(raw); } catch { return raw.slice(1, -1); }
  }
  if (raw.length >= 2 && raw.startsWith("'") && raw.endsWith("'")) return raw.slice(1, -1).replace(/''/g, "'");
  return raw;
}

export function frontSet(front, key, value) {
  value = value.replace(/\s+/g, " ").trim();
  // a title like 1984 or true is quoted, or it would be read back as a number or yes/no
  const bare = PLAIN.test(value) && !/^(-?\d+(\.\d+)?|true|false)$/.test(value);
  const line = `${key}: ${!value || bare ? value : JSON.stringify(value)}`;
  const rx = new RegExp(`^${key}:.*$`, "m");
  if (rx.test(front)) return value ? front.replace(rx, () => line) : front.replace(new RegExp(`^${key}:.*\\n?`, "m"), "").replace(/\n$/, "");
  return value ? (front.trim() ? `${front}\n${line}` : line) : front;
}

// ---- what kind of scene a heading's {options} make it ------------------------------------------------------

export const SCENE_KINDS = [
  ["", "Scene", ""],
  ["branch", "Branch", '.branch tag="Branch"'],
  ["free", "Free time", '.free tag="Free time"'],
  ["divine", "Divine", '.divine tag="Divine"'],
  ["recap", "Recap", 'tag="Recap"'],
  ["glance", "At a glance", "glance"],
  ["always", "Always up", "always"],
];

/** The kind a scene's options spell, or "custom" for options written by hand (those are left alone). */
export function sceneKind(attrs) {
  const hit = SCENE_KINDS.find(([, , a]) => a === attrs.trim());
  return hit ? hit[0] : "custom";
}
