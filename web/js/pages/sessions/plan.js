// Sessions → Plan tab: writing the plan, suggesting scenes and carrying over unplayed ones.
import { api } from "../../api.js";
import { h, btn, card, clear, empty, toast, toastError, modal, store } from "../../dom.js";
import { icon } from "../../icons.js";
import { pathInput } from "../../components.js";
import { AI, aiPossessive, aiReady, aiLocal, aiOff } from "../../ai.js";
import { money } from "./helpers.js";
import { themedNotes, followTheme } from "../../notestheme.js";
import { blockEditor } from "../../blockeditor.js";

async function attachHtml(ctx, s) {
  let path = ctx.boot.native ? await api.pick_file("html") : null;
  if (!ctx.boot.native) {
    const r = await modal("Attach HTML notes", h("div.field", h("label", "Path to the .html file"),
      pathInput("", (v) => { path = v; }, { kind: "html", placeholder: "C:/Users/you/Documents/Session_03_The_Drowned_Chapel.html" })),
    [{ label: "Cancel", kind: "ghost", value: false }, { label: "Attach", kind: "primary", value: true }]);
    if (!r) return;
  }
  if (!path) return;
  try {
    await api.attach_session_html(s.id, path);
    toast("Notes attached", "Copied into the session folder.", "good", "check");
    ctx.go("sessions", { id: s.id, tab: "notes" });
  } catch (e) { toastError(e); }
}

const BLOCKS = [
  ["Scene", "scroll", "\n## New Scene\n"],
  ["Read aloud", "feather", "\n:::read\nDescribe what they see.\nSomeone: \"A line of dialogue.\"\n:::\n"],
  ["Divine voice", "sparkle", "\n:::divine\nSomeone: \"Words in gold.\"\n:::\n"],
  ["NPC lines", "list", "\n- **When asked about…**\n  > Something they might say.\n  > Another option.\n"],
  ["Note / secret", "lock", "\n:::note\n**Secret.** Something the players don't know yet.\n:::\n"],
  ["Character card", "heart", "\n:::pc Name\n~ Theme: what this scene asks of them\n- A beat for this character.\n:::\n"],
  ["Menu item", "box", "\n:::act Place or activity | one-line description\n:::read\nWhat they find.\n:::\n- What can happen here.\n:::\n"],
  ["Check", "check", "\n~ Wisdom (Perception) check, DC 13.\n"],
  ["Table", "columns", "\n| Item | Price | Notes |\n|---|---|---|\n| Something | 50 gp | |\n"],
];

export async function planTab(ctx, body, s) {
  let plan = await api.plan(s.id);
  if (!plan.exists) {
    if (s.html_url) {
      const frame = h("iframe.notes-frame", { src: s.html_url + "?t=" + Date.now(), title: "Session notes", sandbox: "allow-scripts allow-popups allow-popups-to-escape-sandbox" });
      clear(body, h("div.row", { style: { marginBottom: "var(--s3)" } },
        h("span.muted.small.grow", "Your HTML notes, exactly as they print."),
        btn("Convert to blocks", { icon: "edit", size: "sm", kind: "primary", onclick: async () => {
          try { await api.start_plan(s.id); toast("Converted to blocks", "The original file is kept as plan.original.html.", "good", "check"); ctx.go("sessions", { id: s.id, tab: "notes" }); } catch (e) { toastError(e); }
        } }),
        btn("Open in browser", { icon: "external", size: "sm", kind: "ghost", onclick: () => window.open(s.html_url, "_blank") }),
        btn("Replace", { icon: "upload", size: "sm", onclick: () => attachHtml(ctx, s) })), frame);
      return;
    }
    // the starter picked last time is the main button next time
    const last = store.get("planStarter", "classic");
    const start = (kind, label, title) => btn(label, { icon: kind === last ? "plus" : null, kind: kind === last ? "primary" : "", title, onclick: async () => {
      store.set("planStarter", kind);
      await api.start_plan(s.id, kind).catch(toastError);
      ctx.go("sessions", { id: s.id, tab: "notes" });
    } });
    clear(body, card({ title: "Plan" }, empty("scroll", "No plan yet", "Start from:",
      h("div.row", { style: { justifyContent: "center" } },
        start("classic", "Classic", "An opening, a scene, a fight, a shop and a cliffhanger, ready to fill in"),
        start("blank", "Blank", "One empty scene"),
        plan.can_copy_layout ? start("layout", "Last session's layout", "The same scenes and blocks as the last session's plan, emptied") : null,
        btn("Attach HTML notes", { icon: "upload", kind: "ghost", onclick: () => attachHtml(ctx, s) })))));
    return;
  }

  // one plan, two views of it: blocks you drag, or the Markdown itself. Whichever is showing holds the latest text.
  let view = store.get("planView", "blocks");
  const ta = h("textarea.input.editor.plan-editor", { value: plan.text, spellcheck: true });
  const blocks = blockEditor({ text: plan.text, sid: s.id, vault: true, onChange: () => edited() });
  const text = () => (view === "blocks" ? blocks.getText() : ta.value);
  const countEl = h("span.small.faint.grow");
  const drawCount = (w) => {
    countEl.textContent = [plan.scenes.length ? `${plan.scenes.length} sections` : null,
      `${w.words.toLocaleString()} words`, w.read_aloud ? `${w.read_aloud.toLocaleString()} read aloud` : null, "saves to plan.md and plan.html"].filter(Boolean).join(" · ");
  };
  drawCount(plan.words);
  const frame = h("iframe.plan-preview", { sandbox: "allow-same-origin", title: "Preview" });
  followTheme(frame);
  let dirty = false, timer = null;
  const refresh = async () => {
    try {
      const y = frame.contentWindow?.scrollY || 0;
      const [html, words] = await Promise.all([api.preview_plan(s.id, text()), api.plan_words(text())]);
      frame.srcdoc = themedNotes(html);
      drawCount(words);
      frame.onload = () => { try { frame.contentWindow.scrollTo(0, y); } catch { /* ignore */ } };
    } catch (e) { toastError(e); }
  };
  const edited = () => { dirty = true; saveBtn.disabled = false; clearTimeout(timer); timer = setTimeout(refresh, 400); };
  ta.addEventListener("input", edited);
  const insert = (md) => {
    if (view === "blocks") return blocks.insertMarkdown(md);
    const at = ta.selectionStart;
    ta.value = ta.value.slice(0, at) + md + ta.value.slice(ta.selectionEnd);
    ta.selectionStart = ta.selectionEnd = at + md.length;
    ta.focus();
    ta.dispatchEvent(new Event("input"));
  };
  const load = (p) => { plan = p; ta.value = p.text; blocks.setText(p.text); dirty = false; saveBtn.disabled = true; refresh(); drawNudges(); };
  const save = async () => {
    try {
      let r = await api.save_plan(s.id, text(), plan.version);
      if (r.conflict) {
        const pick = await modal("plan.md changed outside Lore Studio", h("p.muted", { style: { margin: 0 } },
          "Something else edited this plan since you opened it. Your edits are kept in plan.unsaved.md either way."),
        [{ label: "Cancel", kind: "ghost", value: false }, { label: "Reload from disk", value: "reload" }, { label: "Overwrite anyway", kind: "danger solid", value: "overwrite" }]);
        if (pick === "reload") return load(r);
        if (pick !== "overwrite") return;
        r = await api.save_plan(s.id, text());
      }
      plan = r; dirty = false; saveBtn.disabled = true; toast("Plan saved", "The HTML notes were updated too.", "good", "check", 1800); drawNudges();
    } catch (e) { toastError(e); }
  };
  // coming back from another editor is when outside edits show up; with no unsaved edits, just show them
  const onFocus = async () => {
    if (dirty) return;
    const p = await api.plan(s.id).catch(() => null);
    if (p && p.version !== plan.version && !dirty) load(p);
  };
  window.addEventListener("focus", onFocus);

  // open loose threads that involve someone or something in this plan, so nothing dangling is forgotten
  const nudgeBox = h("div");
  const drawNudges = async () => {
    const list = await api.thread_nudges(s.id, text()).catch(() => []);
    clear(nudgeBox, list.length ? h("details.plan-nudges", { open: list.length <= 3 },
      h("summary", icon("link"), ` ${list.length} open thread${list.length === 1 ? "" : "s"} involve${list.length === 1 ? "s" : ""} people or places in this plan`),
      h("div.stack.sm", list.map((t) => h("div.nudge",
        h("span.chip.sm", t.kind || "thread"),
        h("div.grow", h("b", t.title), t.detail ? h("span.small.faint", " · " + t.detail) : null, h("div.tiny.faint", "Shares: " + t.shared.join(", "))),
        btn("Add to plan", { icon: "plus", size: "sm", kind: "ghost", title: "Insert a GM note about this thread at the cursor",
          onclick: () => insert(`\n:::note\n**Loose thread: ${t.title}.** ${t.detail}\n:::\n`) }))))) : null);
  };
  const saveKey = (e) => { if ((e.ctrlKey || e.metaKey) && e.key === "s") { e.preventDefault(); save(); } };
  blocks.el.addEventListener("keydown", saveKey);
  ta.addEventListener("keydown", (e) => {
    saveKey(e);
    if (e.key === "Tab") { e.preventDefault(); insert("  "); }
  });
  ctx.onLeave(() => {
    window.removeEventListener("focus", onFocus);
    blocks.destroy();
    if (dirty && !ctx._discard) api.save_plan(s.id, text(), plan.version).then((r) => {
      if (r.conflict) toast("Plan not saved", "plan.md changed outside Lore Studio, so your edits went to plan.unsaved.md.", "warn", "alert", 0);
    }).catch(() => {});
  });
  ctx.guard(() => dirty);
  const saveBtn = btn("Save", { icon: "save", kind: "primary", size: "sm", disabled: true, onclick: save });

  const mdTools = h("span.plan-md-tools", BLOCKS.map(([label, ic, md]) => btn(label, { icon: ic, size: "sm", kind: "ghost", onclick: () => insert(md) })));
  const toolbar = h("div.plan-tools",
    mdTools,
    h("div.spacer"),
    btn("Previously on", { icon: "history", size: "sm", kind: "ghost", title: "Insert the last recap as a read-aloud", onclick: async () => {
      const prev = await api.previously(s.id).catch(() => "");
      if (!prev) return toast("No earlier recap to use", "", "warn", "info");
      insert(`\n## Previously {tag="Recap"}\n:::read Read aloud · Previously\n${prev}\n:::\n`);
    } }),
    aiOff() ? null : btn("Suggest a scene", { icon: "feather", size: "sm", onclick: () => suggestScene(ctx, s, insert) }));

  const help = h("details.plan-help", h("summary", "How plans are written"), h("div.small.muted",
    h("p", h("b", "## Title"), " starts a scene (numbered automatically from ", h("code", "first_scene"), "). Add ", h("code", '{.branch tag="Branch"}'), " for a coloured tag, ", h("code", "{glance}"), " for the at-a-glance section."),
    h("p", h("code", ":::read"), ", ", h("code", ":::divine"), ", ", h("code", ":::note"), ", ", h("code", ":::pc Name"), ", ", h("code", ":::act Name | description"), ", ", h("code", ":::cast"), " … ", h("code", ":::"), " make the boxes. Inside read-aloud, ", h("code", 'Name: "words"'), " is dialogue and ", h("code", "~ text"), " is a check line."),
    h("p", "Everything else is GM notes in Markdown. Under a bullet, indented ", h("code", "> lines"), " are quoted options (", h("code", ">>"), " for gold). In the at-a-glance list, ", h("code", "- branch: Text | 10 min"), " adds the time."),
    h("p", h("code", ":::columns"), " puts blocks side by side: one ", h("code", ":::col Title"), " … ", h("code", ":::"), " per column. A scene marked ", h("code", "{always}"), " stays on screen in live mode. ", h("code", "![caption](images/map.png)"), " on its own line is a picture.")));

  const viewPick = h("div.seg", { role: "group", "aria-label": "How to edit the plan" },
    [["blocks", "Blocks"], ["markdown", "Markdown"]].map(([v, label]) => h("button", { type: "button", "data-view": v, title: v === "markdown" ? "Advanced: the plan as plain text" : "Drag blocks around",
      onclick: () => { if (v !== view) setView(v); } }, label)));
  function setView(v) {
    // carry the text across, so nothing typed in one view is missing from the other
    if (v === "markdown") ta.value = blocks.getText();
    else if (ta.value !== blocks.getText()) blocks.setText(ta.value);   // untouched Markdown keeps the blocks' undo history
    store.set("planView", view = v);
    showView();
  }
  function showView() {
    for (const b of viewPick.children) { b.classList.toggle("on", b.dataset.view === view); b.setAttribute("aria-pressed", b.dataset.view === view); }
    ta.hidden = help.hidden = mdTools.hidden = view === "blocks";
    blocks.el.hidden = view !== "blocks";
  }
  showView();

  clear(body,
    h("div.row.plan-bar",
      viewPick,
      countEl,
      btn("Carry over…", { icon: "right", size: "sm", kind: "ghost", title: "Start the next session from scenes you didn't reach", onclick: () => carryOver(ctx, s, plan) }),
      btn("Open notes", { icon: "eye", size: "sm", kind: "ghost", onclick: () => notesView(s, text(), async () => { if (dirty) await save(); }) }),
      saveBtn),
    toolbar, nudgeBox, help,
    h("div.plan-split", h("div.plan-edit", blocks.el, ta), frame));
  refresh();
  drawNudges();
}

async function suggestScene(ctx, s, insert) {
  if (!aiReady()) return toast(...aiSetupHint(), "warn", "key");
  const idea = h("textarea.input", { rows: 3, placeholder: "What should happen? (optional)" });
  const ok = await modal("Suggest a scene", h("div.stack.sm", idea,
    h("p.tiny.faint", { style: { margin: 0 } }, `${AI()} reads this plan, your open loose threads, the last recap and matching lore pages, and writes one scene in plan format.${aiLocal() ? "" : " Usually a few cents."}`)),
  [{ label: "Cancel", kind: "ghost", value: false }, { label: "Suggest", kind: "primary", icon: "feather", value: true }]);
  if (!ok) return;
  toast(`${AI()} is writing a scene…`, "", "", "feather", 4000);
  try {
    const r = await api.suggest_scene(s.id, idea.value);
    const view = h("textarea.input.editor.short", { value: r.text });
    const use = await modal(`${aiPossessive()} scene`, h("div.stack.sm", view, h("p.tiny.faint", { style: { margin: 0 } }, `${r.model.replace(/^local:/, "")}${r.cost ? ` · about ${money(r.cost)}` : ""}. Edit it here or after inserting.`)),
      [{ label: "Discard", kind: "ghost", value: false }, { label: "Insert at cursor", kind: "primary", value: true }], { wide: true });
    if (use) insert("\n" + view.value.trim() + "\n");
  } catch (e) { toastError(e); }
}

async function carryOver(ctx, s, plan) {
  const picks = new Set();
  const rows = plan.scenes.map((sc) => h("label.check", h("input", { type: "checkbox", onchange: (e) => { e.target.checked ? picks.add(sc.id) : picks.delete(sc.id); } }), `${sc.tag ? sc.tag + " · " : ""}${sc.title}`));
  const title = h("input.input", { placeholder: "Title of the next session" });
  const ok = await modal("Carry scenes over to the next session", h("div.stack",
    h("p.small.muted", { style: { margin: 0 } }, "Pick the scenes the party didn't reach."),
    h("div.stack.sm", rows), h("div.field", h("label", "Next session's title"), title)),
  [{ label: "Cancel", kind: "ghost", value: false }, { label: "Create next session", kind: "primary", value: true }]);
  if (!ok || !picks.size) return;
  try { const id = await api.carry_over(s.id, [...picks], title.value.trim()); ctx.go("sessions", { id, tab: "notes" }); } catch (e) { toastError(e); }
}

// The notes full size inside the app, in its theme. "Open in browser" shows the saved plan.html, for printing or sharing.
async function notesView(s, text, saveFirst) {
  const frame = h("iframe.notes-full", { sandbox: "allow-same-origin", title: "Session notes" });
  followTheme(frame);
  const close = () => { box.remove(); document.removeEventListener("keydown", onKey, true); };
  const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  const box = h("div.lightbox.notes-view",
    h("div.lb-bar",
      h("b.grow", s.title),
      btn("Open in browser", { icon: "external", size: "sm", kind: "ghost", onclick: async () => { close(); await saveFirst(); window.open(`/c/sessions/${s.id}/plan.html?t=${Date.now()}`, "_blank"); } }),
      btn("", { icon: "x", size: "sm", kind: "ghost", title: "Close", onclick: close })),
    frame);
  document.addEventListener("keydown", onKey, true);
  frame.addEventListener("load", () => frame.contentDocument?.addEventListener("keydown", onKey));   // after a click, keys go to the notes
  document.body.append(box);
  try { frame.srcdoc = themedNotes(await api.preview_plan(s.id, text)); } catch (e) { close(); toastError(e); }
}
