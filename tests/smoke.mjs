// Browser smoke test: open every page of a small campaign and fail on any page error.
// Used by .github/workflows/checks.yml:  SMOKE_URL=http://127.0.0.1:8765 SMOKE_CAMPAIGN=/tmp/camp node tests/smoke.mjs
import { chromium } from "playwright";

const url = process.env.SMOKE_URL || "http://127.0.0.1:8765";
const campaignPath = process.env.SMOKE_CAMPAIGN || "/tmp/smoke_campaign";
const call = async (method, ...args) => {
  const r = await fetch(`${url}/api/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ args }) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error}`);
  return j.result;
};

await call("create_campaign", campaignPath, "Smoke Test");
await call("new_page", null, "Characters");
await call("new_page", "Characters", "John Doe");
const sessionId = await call("new_session", "The Better Job", 0);
await call("foundry_send_page", "Characters/John Doe", true);
await call("add_thread", "Who sent the letter?", "Unsigned, smells of brine.", "question");

const browser = await chromium.launch(process.env.SMOKE_CHANNEL ? { channel: process.env.SMOKE_CHANNEL } : {});
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
await page.goto(url);
await page.waitForTimeout(800);
const monster = await call("monster_new", "srd", "goblin");
const pc = (await call("party")).party[0] || await call("party_save", { character: "Jane Roe", player: "Alex" });
const enc = await call("encounter_save", { name: "Ambush", session: sessionId, groups: [{ kind: "monster", ref: monster.id, count: 3 }, { kind: "srd", ref: "wolf", count: 2 }] });
const routes = [
  ["monsters", {}], ["monsters", { id: monster.id }], ["monsters", { enc: enc.id }], ["party", {}], ["party", { id: pc.id }], ["live", { id: sessionId }],
  ["home", {}], ["sessions", {}], ["lore", { id: "index" }], ["lore", { id: "Characters/John Doe" }],
  ["lore", { id: "Characters/John Doe", edit: true }], ["lore", { q: "#character" }], ["graph", {}],
  ["live", {}], ["maps", {}], ["threads", {}], ["threads", { view: "review" }], ["threads", { view: "resolved" }],
  ["sessions", { id: sessionId, tab: "recap" }], ["sessions", { id: sessionId, tab: "transcript" }], ["sessions", { id: sessionId, tab: "notes" }], ["sessions", { id: sessionId, tab: "files" }],
  ["settings", { section: "campaign" }], ["settings", { section: "claude" }], ["settings", { section: "transcription" }],
  ["settings", { section: "obs" }], ["settings", { section: "foundry" }], ["settings", { section: "discord" }], ["settings", { section: "appearance" }], ["settings", { section: "reading" }],
  ["settings", { section: "about" }], ["chat", {}], ["calendar", {}], ["calendar", { tab: "setup" }], ["clocks", {}], ["handouts", {}], ["settings", { section: "playersite" }], ["timeline", {}], ["boards", {}], ["stats", {}], ["welcome", {}],
];
for (const [id, params] of routes) {
  await page.evaluate(([i, p]) => window.ctx.go(i, p), [id, params]);
  await page.waitForTimeout(500);
  // screen readers move by heading, so a level skipped (h1 then h3) hides where a section starts; notes written in Markdown are the user's own
  const skip = await page.evaluate(() => {
    let last = 1;
    for (const el of document.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
      if (!el.offsetParent || el.closest(".md")) continue;
      const n = Number(el.tagName[1]);
      if (n > last + 1) return `${el.tagName} "${el.textContent.trim().slice(0, 40)}"`;
      last = n;
    }
    return null;
  });
  if (skip) errors.push(`${id} ${JSON.stringify(params)} skips a heading level at ${skip}`);
  console.log("ok", id, JSON.stringify(params));
}
// a session row on Home opens from the keyboard
await page.evaluate(() => window.ctx.go("home", {}));
await page.waitForTimeout(500);
await page.focus(".list-row.click");
await page.keyboard.press("Enter");
await page.waitForTimeout(500);
if (await page.evaluate(() => window.ctx.page.id) !== "sessions") errors.push("A row on Home doesn't open from the keyboard");
// On the Party page, a card with a shorter header shows more of its backstory
const story = "They left home after a storm took the family boat and never looked back. ".repeat(6);
await call("party_save", { character: "Pip", player: "Lee", backstory: story });
await call("party_save", { character: "Mira Vance of the Long Salt Road, Warden of the Grey Marsh and the Sunken Chapel", player: "Sam", backstory: story });
await page.evaluate(() => window.ctx.go("party", {}));
await page.waitForTimeout(800);
const clamps = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll(".pc-card > .clamp3")].map((p) => [p.parentElement.querySelector("b").textContent, getComputedStyle(p).webkitLineClamp])));
if (!(Number(clamps.Pip) > 3)) errors.push(`The short Party card didn't fill its spare room: ${JSON.stringify(clamps)}`);
// A chosen portrait shows on the Party page, and comes off again with Remove portrait
const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const pip = (await call("party")).party.find((x) => x.character === "Pip");
await call("party_set_portrait", pip.id, { data_url: png });
await page.evaluate((id) => window.ctx.go("party", { id }), pip.id);
await page.waitForTimeout(800);
if (!(await page.$('.pc-portrait-btn img[src^="/c/party/"]'))) errors.push("The chosen portrait doesn't show on the character page");
await page.getByRole("button", { name: "Remove portrait" }).click();
await page.waitForTimeout(800);
if (await page.$(".pc-portrait-btn img")) errors.push("Remove portrait didn't remove it");
// Session notes in the app take on the theme in use, CSS theme included, and follow a switch to light or dark
await call("add_css_theme", "Smoke", "html[data-notes] h1 { --smoke: 1; }");
await call("save_settings", { theme: { style: "glass", base: "dark", family: "default", css: "Smoke" } });
await call("start_plan", sessionId);
await page.goto(url);
await page.waitForTimeout(800);
await page.evaluate((id) => window.ctx.go("sessions", { id, tab: "notes" }), sessionId);
await page.waitForTimeout(1200);
await page.getByRole("button", { name: "Open notes" }).click();
await page.waitForTimeout(800);
const notesTheme = () => page.evaluate(() => {
  const doc = document.querySelector("iframe.plan-preview")?.contentDocument;
  return doc ? { notes: doc.documentElement.hasAttribute("data-notes"), base: doc.documentElement.dataset.base,
    css: doc.getElementById("app-css-theme")?.textContent || "",
    // custom.css comes after the theme, so it still wins inside the notes
    customLast: !!doc.querySelector('#app-css-theme ~ link[href$="custom.css"]'),
    // the notes' text colour is the theme's, in dark as well as light
    fgMatches: getComputedStyle(doc.documentElement).getPropertyValue("--fg").trim() === getComputedStyle(doc.documentElement).getPropertyValue("--text").trim() } : null;
});
let seen = await notesTheme();
if (!seen?.notes || seen.base !== "dark" || !seen.css.includes("--smoke") || !seen.fgMatches || !seen.customLast) errors.push(`The plan preview didn't take on the theme: ${JSON.stringify(seen)}`);
await page.evaluate(() => { document.documentElement.dataset.base = "light"; });
await page.waitForTimeout(300);
seen = await notesTheme();
if (seen?.base !== "light" || !seen.fgMatches) errors.push("The plan preview didn't follow the switch to light");
await call("save_settings", { theme: { style: "glass", base: "light", family: "default", css: "" } });
// In live mode's Rearrange, arrow keys in a block's menu move through the menu, not on to the next scene (#132)
await page.evaluate((id) => window.ctx.go("live", { id }), sessionId);
await page.waitForTimeout(1200);
const nowPlaying = () => page.locator(".live-bar h1").textContent();
const playing = await nowPlaying();
await page.getByRole("button", { name: "Rearrange" }).click();
await page.waitForTimeout(800);
await page.locator(".be-block .be-grip").first().click();
await page.keyboard.press("ArrowRight");
await page.waitForTimeout(800);
if (await nowPlaying() !== playing || !(await page.$(".be"))) errors.push("An arrow key in a block's menu changed the scene in live mode");
await page.keyboard.press("Escape");
await page.getByRole("button", { name: "Done" }).click();
await page.waitForTimeout(500);
// Rearrange keeps the editor open, and the edits, when saving the plan fails; the next save has them (#134)
await page.getByRole("button", { name: "Rearrange" }).click();
await page.waitForTimeout(800);
await page.route("**/api/save_plan", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ error: "The disk is full." }) }));
await page.locator(".be-title").fill("Renamed Live");
await page.getByRole("button", { name: "Done" }).click();
await page.waitForTimeout(1200);
if (!(await page.$(".be"))) errors.push("Rearrange closed although saving the plan failed");
await page.unroute("**/api/save_plan");
for (const t of await page.$$(".toast")) await t.evaluate((el) => el.remove());
await page.getByRole("button", { name: "Done" }).click();
await page.waitForTimeout(1200);
if (await page.$(".be") || !(await call("plan", sessionId)).text.includes("## Renamed Live")) errors.push("Edits made before a failed save weren't saved by the next one");
// The vault form links the lore page whose name is typed, and never quietly keeps the old link (#134)
await call("new_page", null, "Millbrook");
const smith = await call("vault_save", { kind: "npc", title: "The Smith", about: "Characters/John Doe", fields: {}, notes: "" });
await page.evaluate((id) => window.ctx.go("lore", { id }), smith.id);
await page.waitForTimeout(800);
await page.getByTitle("Edit in the vault").click();
await page.waitForTimeout(500);
await page.getByPlaceholder("Find a lore page").fill("Nowhere At All");
await page.getByRole("button", { name: "Save", exact: true }).click();
await page.waitForTimeout(600);
if ((await call("vault_entry", smith.id)).about !== "Characters/John Doe" || !(await page.getByPlaceholder("Find a lore page").count())) errors.push("The vault form saved a lore page name that matches nothing");
await page.getByPlaceholder("Find a lore page").fill("millbrook");
await page.getByRole("button", { name: "Save", exact: true }).click();
await page.waitForTimeout(800);
if ((await call("vault_entry", smith.id)).about !== "Millbrook") errors.push("The vault form didn't link the lore page whose name was typed");
// Timeline: blocks on nearly the same date never draw their labels over each other or over the lane name
for (let d = 1; d <= 6; d++) await call("timeline_save_block", { title: `A block with a fairly long name ${d}`, start: { y: 1, m: 0, d } });
await page.evaluate(() => localStorage.removeItem("ls:timelineCam"));
await page.evaluate(() => window.ctx.go("timeline", {}));
await page.waitForTimeout(800);
const clashes = await page.evaluate(() => {
  const boxes = (sel) => [...document.querySelectorAll(sel)].map((el) => el.getBoundingClientRect());
  const hit = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  const labels = boxes(".tl-block .tl-text"), names = boxes(".tl-lane-name");
  let n = 0;
  labels.forEach((a, i) => { labels.slice(i + 1).forEach((b) => { if (hit(a, b)) n++; }); names.forEach((b) => { if (hit(a, b)) n++; }); });
  return { n, labels: labels.length };
});
if (clashes.labels < 6 || clashes.n) errors.push(`Timeline labels overlap: ${JSON.stringify(clashes)}`);
// the today line sits under the blocks, so it never cuts through a label
const layers = await page.evaluate(() => [".tl-block", ".tl-now"].map((q) => Number(getComputedStyle(document.querySelector(q)).zIndex)));
if (!(layers[0] > layers[1])) errors.push(`The today line is drawn over timeline labels: ${JSON.stringify(layers)}`);
// A recipe page shows each recipe as a card, and Send to Fabricate opens the review screen (Fabricate faked)
await call("new_page", null, "Crafting");
await call("save_page", "Crafting", { title: "Crafting", type: "recipes" }, "## Potion of Healing\nMakes: 1 Potion of Healing\nNeeds: 2 Healing Herb, 25 gp\nCheck: Moderate\n\n## Torch\nMakes: 1 Torch\nNeeds: 1 Stick\n");
const fab = {
  fabricate_systems: [{ id: "alch", name: "Alchemy" }],
  fabricate_prepare: { system: { id: "alch", name: "Alchemy" }, units: [], tiers: [{ id: "t1", name: "Moderate" }], problems: [],
    recipes: [{ name: "Potion of Healing", check: "Moderate" }, { name: "Torch", check: "" }], checks: [{ name: "Moderate", tier: "t1" }],
    rows: [{ key: "item:healing herb", kind: "item", name: "Healing Herb", pick: "Item.h", candidates: [{ uuid: "Item.h", name: "Healing Herb", source: "World" }] },
      { key: "item:stick", kind: "item", name: "Stick", pick: null, candidates: [] }] },
  fabricate_send: { created: 2, updated: 0, failed: [] },
};
let fabSent = null;
await page.route("**/api/fabricate_*", (route) => {
  const name = route.request().url().split("/api/")[1];
  if (name === "fabricate_send") fabSent = JSON.parse(route.request().postData()).args;
  route.fulfill({ contentType: "application/json", body: JSON.stringify({ result: fab[name] }) });
});
await page.evaluate(() => window.ctx.go("lore", { id: "Crafting" }));
await page.waitForTimeout(600);
if ((await page.$$(".recipe-card")).length !== 2) errors.push("The recipe page doesn't show its two recipes as cards");
await page.getByRole("button", { name: "Send to Fabricate" }).click();
await page.getByRole("button", { name: "Next" }).click();
await page.waitForTimeout(400);
if ((await page.$$(".fab-row")).length !== 3) errors.push("The review screen doesn't list a row per name and per check");
if ((await page.locator(".fab-row .fab-name").first().textContent()) !== "Stick") errors.push("The review screen doesn't list unpicked names first");
await page.getByRole("button", { name: "Create all missing" }).click();
if (await page.getByRole("button", { name: /Create all missing/ }).count()) errors.push("Create all missing stays on screen after it's used");
await page.getByRole("button", { name: "Send", exact: true }).click();
await page.waitForTimeout(400);
if (fabSent?.[2]?.["item:stick"] !== "create" || fabSent?.[2]?.["item:healing herb"] !== "Item.h") errors.push(`The review screen sent the wrong picks: ${JSON.stringify(fabSent)}`);
await page.unroute("**/api/fabricate_*");
// the editor's Kind of page switch makes a page a recipe page
await call("new_page", null, "More Recipes");
await page.evaluate(() => window.ctx.go("lore", { id: "More Recipes", edit: true }));
await page.waitForTimeout(500);
await page.getByRole("button", { name: "Crafting recipes" }).click();
await page.getByRole("button", { name: "Save" }).click();
await page.waitForTimeout(500);
if ((await call("lore_page", "More Recipes")).meta.type !== "recipes") errors.push("The Kind of page switch didn't save the page as a recipe page");
// the recipe form adds a recipe and saves it as Markdown
await page.evaluate(() => window.ctx.go("lore", { id: "Crafting", edit: true }));
await page.waitForTimeout(600);
if ((await page.$$(".recipe-edit")).length !== 2) errors.push("The recipe form doesn't show the page's two recipes");
if (!(await page.$('.recipe-form datalist option[value="Stick"]'))) errors.push("The recipe form doesn't suggest names already on the page");
await page.getByRole("button", { name: "Add recipe" }).click();
const rope = page.locator(".recipe-edit").nth(2);
await rope.getByLabel("Recipe name").fill("Rope");
await rope.locator(".recipe-amount").nth(0).getByPlaceholder("Name").fill("Rope");
await rope.locator(".recipe-amount").nth(1).getByLabel("Needs quantity").fill("3");
await rope.locator(".recipe-amount").nth(1).getByPlaceholder("Name").fill("Hemp");
await page.getByRole("button", { name: "Save" }).click();
await page.waitForTimeout(600);
const saved = (await call("lore_page", "Crafting")).body;
if (!saved.includes("## Rope\nMakes: 1 Rope\nNeeds: 3 Hemp") || !saved.includes("## Potion of Healing\nMakes: 1 Potion of Healing")) errors.push(`The recipe form saved the wrong Markdown: ${JSON.stringify(saved)}`);
// A CSS theme's category colours reach colours the app picks itself, like the encounter difficulty bar (#73)
await call("party_save", { character: "Kai", player: "Bo", level: 1 });   // the meter needs party levels
await call("add_css_theme", "Cats", ":root { --corner-shape: bevel; --cat-1: rgb(1, 1, 1); --cat-2: rgb(2, 2, 2); --cat-3: rgb(3, 3, 3); --cat-4: rgb(4, 4, 4); } html[data-style][data-family][data-base] { --bg: rgb(5, 5, 5); --bg2: rgb(5, 5, 5); }");
await call("save_settings", { theme: { style: "glass", base: "dark", family: "default", css: "Cats" } });
await page.goto(url);
await page.waitForTimeout(800);
await page.evaluate((id) => window.ctx.go("monsters", { enc: id }), enc.id);
await page.waitForTimeout(800);
const diff = await page.evaluate(() => {
  const el = document.querySelector(".enc-fill");
  return el ? { kind: [...el.classList].find((c) => c !== "enc-fill"), bg: getComputedStyle(el).backgroundColor } : null;
});
const slot = { easy: 4, medium: 3, hard: 2, deadly: 1 }[diff?.kind];
if (!slot || diff.bg !== `rgb(${slot}, ${slot}, ${slot})`) errors.push(`The difficulty bar ignored the theme's --cat-${slot}: ${JSON.stringify(diff)}`);
// the selector the wiki gives for colours really beats the built-in ones
const pageBg = await page.evaluate(() => getComputedStyle(document.body).backgroundImage);
if (!pageBg.includes("rgb(5, 5, 5)")) errors.push(`A CSS theme's --bg didn't reach the page: ${pageBg}`);
// the graph redraws on a theme switch without errors
await page.evaluate(() => window.ctx.go("graph", {}));
await page.waitForTimeout(600);
// no control inside another one in the graph's tag list
if (!(await page.$(".legend .colour-pick")) || await page.$(".legend button input, .legend button label")) errors.push("The graph's colour picker is missing or inside the tag's button");
// hiding a tag from the keyboard keeps focus on its toggle
await page.focus(".legend-toggle"); await page.keyboard.press("Space");
if (!(await page.evaluate(() => document.activeElement?.matches(".legend-toggle")))) errors.push("Toggling a graph tag loses keyboard focus");
await page.keyboard.press("Space");
// the graph's physics: a dot dropped right next to a pinned one isn't flung away, a busy dot isn't yanked
// by all its pinned neighbours at once, and a big pinned graph settles (one frame at full heat each)
const kicks = await page.evaluate(async () => {
  const { step } = await import("./js/graphforces.js");
  const dot = (x, y, pinned) => ({ x, y, vx: 0, vy: 0, pinned });
  const opts = { spacing: 1, tagPull: 1 };
  const close = [dot(0, 0, true), dot(1, 0, false)];
  step(close, [], opts, 1, null);
  const hub = dot(0, 0, false), leaves = Array.from({ length: 50 }, (_, i) => dot(150, i - 25, true));
  step([hub, ...leaves], leaves.map((l) => [l, hub, "link"]), opts, 1, null);
  const nodes = Array.from({ length: 300 }, (_, i) => dot(Math.cos(i * 2.4) * (60 + i * 3), Math.sin(i * 2.4) * (60 + i * 3), i % 5 === 0));
  for (let i = 5; i < 300; i += 5) { nodes[i].x = nodes[i + 1].x; nodes[i].y = nodes[i + 1].y; }
  const edges = nodes.slice(5).flatMap((n, i) => [[n, nodes[i % 5], "link"], [n, nodes[i % 3], "tag"]]);
  let alpha = 1, last = 0;
  for (let t = 0; t < 260; t++) {
    const was = nodes.map((n) => [n.x, n.y]);
    step(nodes, edges, opts, alpha, null);
    alpha *= 0.985;
    last = Math.max(...nodes.map((n, i) => Math.hypot(n.x - was[i][0], n.y - was[i][1])));
  }
  return { close: close[1].x - 1, hub: Math.hypot(hub.x, hub.y), last };
});
if (kicks.close > 15 || kicks.hub > 15 || kicks.last > 1) errors.push(`The graph's dots fling around or never settle: ${JSON.stringify(kicks)}`);
// a theme's --corner-shape reaches the app's corners, and circles stay round, pseudo-element ones too (#85)
const shapes = await page.evaluate(() => CSS.supports("corner-shape", "bevel") && [[".input"], [".main", "::-webkit-scrollbar-thumb"], [".legend-row .ball"], [".switch .track", "::after"]]
  .map(([q, ps]) => getComputedStyle(document.querySelector(q), ps).getPropertyValue("corner-top-left-shape")));
// Chrome reports bevel as superellipse(0) and round as superellipse(1)
if (shapes && shapes.join() !== "superellipse(0),superellipse(0),superellipse(1),superellipse(1)") errors.push(`The theme's corner shape didn't apply, or a circle lost its shape: ${JSON.stringify(shapes)}`);
// a light-only theme hides the Light/Dark button and shows light, even with dark chosen; other themes keep the button
const modeButton = () => page.$('.rail-btn[aria-label="Light mode"], .rail-btn[aria-label="Dark mode"]');
if (!(await modeButton())) errors.push("The Light/Dark button is missing with a theme that has both looks");
await call("add_css_theme", "Pastel", ":root { --theme-modes: light; }");
await call("save_settings", { theme: { style: "glass", base: "dark", family: "default", css: "Pastel" } });
await page.goto(url);
await page.waitForTimeout(800);
if (await modeButton() || await page.$('.rail-btn[aria-label="Light only"]')) errors.push("A light-only theme still shows the Light/Dark button");
if (await page.evaluate(() => document.documentElement.dataset.base) !== "light") errors.push("A light-only theme didn't show light");
await page.evaluate(() => { document.documentElement.dataset.base = "light"; });
await page.waitForTimeout(300);
await call("save_settings", { theme: { style: "glass", base: "light", family: "default", css: "" } });
// A chip dragged off the GM vault's shelf becomes a vault block in the scene, and blocks still drag afterwards (#130)
await call("vault_save", { kind: "npc", title: "Jane Roe", about: "", fields: { look: "Grey braid" }, notes: "" });
await page.evaluate((id) => window.ctx.go("sessions", { id, tab: "notes" }), sessionId);
await page.waitForTimeout(1200);
const dragTo = async (from, to) => {
  await page.locator(to).first().scrollIntoViewIfNeeded();
  await page.locator(from).first().scrollIntoViewIfNeeded();
  const a = await page.locator(from).first().boundingBox(), b = await page.locator(to).first().boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) { await page.mouse.move(a.x + (b.x + 40 - a.x) * i / 12, a.y + (b.y + b.height / 2 - a.y) * i / 12); await page.waitForTimeout(30); }
  await page.mouse.up();
  await page.waitForTimeout(600);
};
const firstScene = () => page.locator(".be-scenes .be-scene").first().locator(":scope > .be-list > .be-block").count();
await dragTo(".be-shelf-list .be-chip", ".be-scenes .be-list");
if (!(await page.$(".be-scenes .be-list .be-vault")) || await page.$(".be-scenes .be-list > .be-chip")) errors.push("A vault chip dragged into a scene didn't become a vault block");
if (await page.getByRole("button", { name: "Save", exact: true }).isDisabled()) errors.push("Dragging a vault chip into a scene didn't mark the plan as changed");
const had = await firstScene();
await dragTo(".be-scenes .be-scene:nth-child(2) .be-list .be-grip", ".be-scenes .be-scene:nth-child(1) .be-list .be-block");
if (await firstScene() !== had + 1) errors.push("Blocks stopped dragging after a vault chip was dragged in");
await page.getByRole("button", { name: "Save", exact: true }).click();
await page.waitForTimeout(500);
// With AI switched off, the AI pages and buttons are gone and nothing breaks
await call("save_settings", { ai_off: true });
await page.goto(url);
await page.waitForTimeout(800);
for (const [id, params] of [["sessions", { id: sessionId, tab: "recap" }], ["sessions", { id: sessionId, tab: "notes" }], ["lore", { id: "Characters/John Doe" }], ["threads", {}], ["settings", { section: "claude" }], ["chat", {}]]) {
  await page.evaluate(([i, p]) => window.ctx.go(i, p), [id, params]);
  await page.waitForTimeout(400);
  console.log("ok (AI off)", id, JSON.stringify(params));
}
if (await page.evaluate(() => window.ctx.page.id) !== "home") errors.push("The chat page still opens with AI switched off");
if (await page.$('[title="Suggest tags with AI"]')) errors.push("Tag suggestions still show with AI switched off");
await call("save_settings", { ai_off: false });
await browser.close();
if (errors.length) {
  console.error("Page errors:\n" + errors.join("\n"));
  process.exit(1);
}
console.log("All pages opened without errors.");
