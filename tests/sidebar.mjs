// Run by test_sidebar.py: reads {saved, aiOff} as JSON on stdin, answers with railLayout's and railGroups' results.
import { railLayout, railGroups } from "../web/js/sidebar.js";

let input = "";
for await (const chunk of process.stdin) input += chunk;
const { saved, aiOff } = JSON.parse(input);
process.stdout.write(JSON.stringify({ layout: railLayout(saved), rail: railGroups(saved, aiOff) }));
