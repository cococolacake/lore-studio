// Run by test_sidebar.py: reads a saved sidebar layout as JSON on stdin, answers with railLayout's result.
import { railLayout } from "../web/js/sidebar.js";

let input = "";
for await (const chunk of process.stdin) input += chunk;
process.stdout.write(JSON.stringify(railLayout(JSON.parse(input))));
