// Run by test_planblocks.py: reads {op, ...} as JSON on stdin, answers as JSON on stdout.
import { parsePlan, dumpPlan, frontGet, frontSet, sceneKind } from "../web/js/planblocks.js";

let input = "";
for await (const chunk of process.stdin) input += chunk;
const { texts } = JSON.parse(input);
const out = texts.map((t) => {
  const doc = parsePlan(t);
  const types = (bs) => bs.map((b) => (b.type === "columns" ? ["columns", b.cols.map((c) => [c.title, types(c.blocks)])] : b.type));
  let front = frontSet(doc.front, "title", 'Tide & "Bone"');
  front = frontSet(front, "lede", "A new line.");
  return { text: dumpPlan(doc), scenes: doc.scenes.map((s) => [s.title, sceneKind(s.attrs), types(s.blocks)]),
    title: frontGet(doc.front, "title"), retitled: dumpPlan({ ...doc, front }) };
});
process.stdout.write(JSON.stringify(out));
