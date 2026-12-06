// Run by test_planblocks.py: reads {op, ...} as JSON on stdin, answers as JSON on stdout.
import { parsePlan, parsePage, dumpPlan, frontGet, frontSet, sceneKind } from "../web/js/planblocks.js";
import { parseCue, dumpCue, resolve } from "../web/js/cues.js";

let input = "";
for await (const chunk of process.stdin) input += chunk;
const { texts, cue, inv, pages } = JSON.parse(input);
if (pages) {
  process.stdout.write(JSON.stringify(pages.map((t) => { const doc = parsePage(t); return { text: dumpPlan(doc), types: doc.scenes[0].blocks.map((b) => b.type) }; })));
  process.exit(0);
}
if (cue != null) {
  const acts = parseCue(cue);
  process.stdout.write(JSON.stringify({ acts, text: dumpCue(acts), found: acts.filter((a) => !a.raw).map((a) => (a.do === "stopall" ? "all" : resolve(inv, a)?.name ?? null)) }));
  process.exit(0);
}
const out = texts.map((t) => {
  const doc = parsePlan(t);
  const types = (bs) => bs.map((b) => (b.type === "columns" ? ["columns", b.cols.map((c) => [c.title, types(c.blocks)])] : b.type));
  let front = frontSet(doc.front, "title", 'Tide & "Bone"');
  front = frontSet(front, "eyebrow", "1984");
  front = frontSet(front, "lede", "A new line.");
  return { text: dumpPlan(doc), scenes: doc.scenes.map((s) => [s.title, sceneKind(s.attrs), types(s.blocks)]),
    title: frontGet(doc.front, "title"), retitled: dumpPlan({ ...doc, front }) };
});
process.stdout.write(JSON.stringify(out));
