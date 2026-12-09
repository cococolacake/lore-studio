// Live mode: run the session from here. The current scene, beats to tick off, a timestamped scratchpad,
// quick lore lookup, and OBS controls. What you tick and note feeds the recap draft afterwards.
import { api } from "../api.js";
import { h, btn, card, clear, empty, modal, toast, toastError, store } from "../dom.js";
import { icon } from "../icons.js";
import { render } from "../markdown.js";
import { liveWorldCard } from "./calendar.js";
import { clocksCard } from "./clocks.js";
import { foundryPanel } from "../foundrylive.js";
import { handoutCard } from "./handouts.js";
import { boardsCard } from "./boards.js";
import { remindBeforeLive } from "../checklist.js";
import { npcCards, tablesCard } from "../livetools.js";
import { themedNotes, followTheme } from "../notestheme.js";
import { blockEditor } from "../blockeditor.js";

const hms = (sec) => { sec = Math.max(0, Math.floor(sec || 0)); return `${String(Math.floor(sec / 3600)).padStart(2, "0")}:${String(Math.floor(sec % 3600 / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`; };

export default {
  id: "live", label: "Live", icon: "play",

  async mount(ctx, params, root) {
    const sid = params.id || await api.live_session();
    if (!sid) {
      root.append(ctx.header({ title: "Live", icon: "play" }),
        card(null, empty("play", "No sessions yet", "No sessions to run yet.", btn("Go to Sessions", { kind: "primary", onclick: () => ctx.go("sessions") }))));
      return;
    }
    let st = await api.live_state(sid);
    const s = st.session;
    if (s.status === "planned") remindBeforeLive(ctx, sid);
    const obsOn = !!ctx.boot.settings.obs_enabled;
    root.classList.add("live-page");

    // ---- side: scenes
    // a scene is finished only when you say so: tick it in this list or with the button above the scene
    const isDone = (id) => (st.live.finished || []).includes(id);
    const sceneList = () => st.scenes.map((sc) => h("div.side-item.live-scene-item", { class: [sc.id === st.live.current ? "active" : "", isDone(sc.id) ? "finished" : ""].join(" "), onclick: () => go(sc.id) },
      sc.glance ? icon("list") : h("label.check.scene-tick", { title: isDone(sc.id) ? "Finished. Click to mark it unfinished" : "Mark as finished", onclick: (e) => e.stopPropagation() },
        h("input", { type: "checkbox", checked: isDone(sc.id), onchange: (e) => setFinished(sc.id, e.target.checked) })),
      h("button.grow.scene-open", { type: "button" }, h("span", sc.title), h("span.sub", sc.tag))));
    async function setFinished(id, on) {
      try {
        st.live = await api.live_update(sid, { finished: { [id]: on } });
        drawSide();
        drawDoneBtn();
      } catch (e) { toastError(e); }
    }
    const drawSide = () => ctx.side(h("h2", "Live"),
      h("div.small.faint", { style: { margin: "-12px var(--s3) var(--s4)" } }, `Session ${s.number ?? ""}: ${s.title}`),
      st.scenes.length ? sceneList() : h("p.small.muted", { style: { margin: "0 var(--s3)" } }, "This session has no plan yet."),
      h("div.sep"),
      h("button.side-item", { onclick: () => ctx.go("sessions", { id: sid, tab: "notes" }) }, icon("edit"), h("span", "Edit the plan")));
    drawSide();

    // ---- top bar
    const clock = h("span.live-clock.nums", "");
    const recBtn = h("span");
    const drawRec = () => {
      clear(recBtn, !obsOn ? null : st.recording
        ? h("div.row.nowrap", h("span.chip.bad.live", h("span.dot"), "REC"), clock,
          btn("Stop", { icon: "stop", size: "sm", kind: "danger", onclick: async () => {
            try { const r = await api.obs_stop(sid); toast("Recording saved", r.queued ? "Transcription has started." : r.path || "", "good", "check"); st = await api.live_state(sid); drawRec(); } catch (e) { toastError(e); }
          } }))
        : btn("Start recording", { icon: "play", size: "sm", onclick: async () => {
          try { await api.obs_start(sid); st = await api.live_state(sid); drawRec(); toast("Recording", "Have a great session!", "good", "play"); } catch (e) { toastError(e); }
        } }));
    };
    drawRec();
    const tick = async () => {
      if (!st.recording) return;
      try { const o = await api.obs_status(); clock.textContent = o.active ? hms(o.seconds) : "stopped"; } catch { clock.textContent = "OBS?"; }
    };
    const iv = setInterval(tick, 2000);
    tick();
    ctx.onLeave(() => clearInterval(iv));

    const idx = () => st.scenes.findIndex((x) => x.id === st.live.current);
    const nextBtn = btn("Next scene", { icon: "right", kind: "primary", onclick: () => {
      const i = idx();
      if (i < st.scenes.length - 1) go(st.scenes[i + 1].id, true);
    } });
    const prevBtn = btn("", { icon: "left", title: "Previous scene", onclick: () => { const i = idx(); if (i > 0) go(st.scenes[i - 1].id); } });
    const title = h("div.grow", h("div.small.faint", "Now playing"), h("h1.page-title", { style: { margin: 0, fontSize: "24px" } }, ""));
    const rearrangeBtn = btn("Rearrange", { icon: "move", size: "sm", kind: "ghost", title: "Move this scene's blocks around, or change them, without leaving live mode", onclick: () => (editor ? closeEditor() : openEditor()) });
    const doneSlot = h("span");
    function drawDoneBtn() {
      const sc = st.scenes[idx()];
      if (!sc || sc.glance) return clear(doneSlot);
      const on = isDone(sc.id);
      clear(doneSlot, btn(on ? "Finished" : "Mark finished", { icon: "check", size: "sm", kind: on ? "" : "ghost",
        title: on ? "Click to mark this scene unfinished" : "Mark this scene as played", onclick: () => setFinished(sc.id, !on) }));
    }

    // ---- scene frame
    const frame = h("iframe.live-scene", { sandbox: "allow-same-origin", title: "Current scene" });
    followTheme(frame);
    const sceneLinks = () => {
      const seen = new Set();
      return [...(frame.contentDocument?.querySelectorAll(".fl") || [])].map((el) => ({ kind: el.dataset.fl, name: el.dataset.name }))
        .filter((l) => { const k = l.kind + ":" + l.name.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
    };
    const fpanel = foundryPanel(ctx, { sceneLinks, sessionId: sid });
    const sessionHandouts = h("div");
    const liveBoards = h("div");
    const liveEncounters = h("div");
    api.encounters().then((all) => {
      const mine = all.filter((x) => x.session === sid);
      if (!mine.length) return;
      clear(liveEncounters, card({ title: "Encounters" }, h("div.stack.sm", mine.map((x) => h("div.row.nowrap",
        h("button.linkish.grow", { style: { textAlign: "left" }, onclick: () => ctx.go("monsters", { enc: x.id }) }, h("b", x.name), h("span.faint", ` · ${x.monsters} monster${x.monsters === 1 ? "" : "s"}`)),
        btn("Place", { icon: "play", size: "sm", title: "Place hidden tokens in Foundry", onclick: async () => {
          try { const r = await api.encounter_place(x.id, true); toast(`Placed ${r.placed} token${r.placed === 1 ? "" : "s"}`, "Hidden. Reveal them when the fight starts.", "good", "hive"); } catch (e) { toastError(e); }
        } }))))));
    }).catch(() => {});
    api.boards_for(null, sid).then((bs) => { if (bs.length) clear(liveBoards, boardsCard(ctx, bs, { session: sid })); }).catch(() => {});
    api.handouts().then((all) => {
      const mine = all.filter((x) => x.session === sid);
      if (mine.length) clear(sessionHandouts, card({ title: "Handouts" }, h("div.stack.sm", mine.map((x) => handoutCard(ctx, x, { compact: true })))));
    }).catch(() => {});
    // {actor:…}, {table:…}, {scene:…}, {sound:…}, {handout:…} links in the plan run in Foundry
    const wireLinks = (doc) => {
      doc.querySelectorAll(".fl").forEach((el) => el.addEventListener("click", (e) => {
        e.stopPropagation();
        // a {table:…} that's also one of Lore Studio's own tables rolls here, with or without Foundry
        if (el.dataset.fl === "table" && tables.rollByName(el.dataset.name)) return;
        fpanel.act(el.dataset.fl, el.dataset.name);
      }));
      // a cue does its lines in Foundry with one click; it's greyed out while Foundry isn't connected
      doc.querySelectorAll(".cue").forEach((el) => {
        el.tabIndex = 0;
        el.setAttribute("role", "button");
        const paint = () => { const on = fpanel.connected(); el.classList.toggle("off", !on); el.title = on ? "Do this in Foundry" : "Foundry isn't connected"; };
        paint();
        el.addEventListener("mouseenter", paint);
        const go = async (e) => {
          e.stopPropagation();
          paint();
          if (el.classList.contains("busy")) return;
          el.classList.add("busy");
          await fpanel.cue(el.querySelector(".nm").textContent.replace(/^\S+\s/, ""), JSON.parse(el.dataset.cue));
          el.classList.remove("busy");
        };
        el.addEventListener("click", go);
        el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(e); } });
      });
      // cards from the GM vault: the name opens its page beside the scene, and a shop sells from its stock
      doc.querySelectorAll(".vcard[data-vault]").forEach((cardEl) => {
        const pid = cardEl.dataset.vault;
        const nm = cardEl.querySelector(".nm");
        nm.tabIndex = 0;
        nm.setAttribute("role", "button");
        nm.title = "Open its page beside the scene";
        nm.addEventListener("click", () => showPage(pid));
        nm.addEventListener("keydown", (e) => { if (e.key === "Enter") showPage(pid); });
        const again = () => { loadScene(); loadAlways(); };
        const smallBtn = (text, title, onclick) => {
          const b = doc.createElement("button");
          b.className = "sellbtn";
          b.textContent = text;
          b.title = title;
          b.addEventListener("click", async (e) => { e.stopPropagation(); try { await onclick(); again(); } catch (err) { toastError(err); } });
          return b;
        };
        if ([...cardEl.querySelectorAll("dt")].some((dt) => dt.textContent === "Sold")) cardEl.append(smallBtn("Undo this session's sales", "Puts back everything sold this session. Coins and items already changed in Foundry stay as they are.",
          () => api.vault_put_back(pid, sid)));
        cardEl.querySelectorAll(".stock li").forEach((li) => {
          const sell = doc.createElement("button");
          sell.className = "sellbtn";
          sell.textContent = "Sell";
          sell.title = `The party buys one ${li.dataset.item}`;
          sell.addEventListener("click", async (e) => {
            e.stopPropagation();
            try {
              const item = li.dataset.item;
              // with Foundry connected, a sale can also hand the item to a character and take the coins
              const deal = fpanel.connected() ? await askBuyer(item, li.querySelector(".t")?.textContent || "") : {};
              if (!deal) return;
              // the shop first: if it's sold out, nothing changes hands in Foundry
              const shop = await api.vault_sell(pid, item, sid);
              let got = null;
              if (deal.buyer) {
                try { got = await api.foundry_sell(deal.buyer, item, deal.price); } catch (err) {
                  await api.vault_put_back(pid, sid, item).catch(() => {});
                  throw err;
                }
              }
              toast(got ? `Sold ${item} to ${got.buyer}` : `Sold ${item}`, [
                got ? (got.paid ? `Paid ${coins(got.paid)}.` : "No coins taken.") : "",
                got?.short ? `${coins(got.short)} short.` : "",
                got?.from === "new" ? "Foundry had no item by that name, so a plain one was made." : "",
                shop.left == null ? (got ? "" : "Noted on the shop's card.") : shop.left ? `${shop.left} left.` : "That was the last one.",
              ].filter(Boolean).join(" "), "good", "check", 6000);
              loadScene();
              loadAlways();
            } catch (err) { toastError(err); }
          });
          li.append(li.classList.contains("out") ? "" : sell, smallBtn("+1", `Put one ${li.dataset.item} back: takes back the last sale, or adds one to the stock`, () => api.vault_put_back(pid, sid, li.dataset.item)));
        });
      });
    };

    const coins = (cp) => [[100, "gp"], [10, "sp"], [1, "cp"]].map(([w, c]) => { const n = Math.floor(cp / w); cp %= w; return n ? `${n} ${c}` : ""; }).filter(Boolean).join(" ") || "0 gp";
    /** Who is buying, and for how much. {buyer, price}, {} to only note the sale, or null when cancelled. */
    async function askBuyer(item, price) {
      const buyers = await api.foundry_buyers().catch(() => []);
      if (!buyers.length) return {};
      const key = `liveBuyer:${sid}`;
      const who = h("select.select", { "aria-label": "Who is buying" },
        h("option", { value: "" }, "Nobody in Foundry: only note the sale"),
        buyers.map((b) => h("option", { value: b.id, selected: b.id === store.get(key) }, `${b.name}${b.group ? " (party)" : ""} · ${coins(b.funds)}`)));
      const cost = h("input.input", { value: price, placeholder: "Free", "aria-label": "Price" });
      const warn = h("div.help");
      const check = async () => {
        const b = buyers.find((x) => x.id === who.value), cp = await api.price_cp(cost.value).catch(() => null);
        warn.textContent = !b ? "" : cp == null ? (cost.value.trim() ? "That isn't a price in coins, so no coins are taken." : "No coins are taken.")
          : cp > b.funds ? `${b.name} only has ${coins(b.funds)}. They'll pay what they have and you can settle the rest at the table.` : "";
      };
      who.addEventListener("change", check);
      cost.addEventListener("input", () => { clearTimeout(cost._t); cost._t = setTimeout(check, 250); });
      check();
      const ok = await modal(`Sell ${item}`, h("div.stack",
        h("div.field", h("label", "Who is buying"), who),
        h("div.field", h("label", "Price"), cost, warn),
        h("p.tiny.faint", { style: { margin: 0 } }, "The buyer gets the item on their sheet in Foundry and the coins come off it.")),
      [{ label: "Cancel", kind: "ghost", value: false }, { label: "Sell", kind: "primary", icon: "check", value: true }]);
      if (!ok) return null;
      store.set(key, who.value);
      return who.value ? { buyer: who.value, price: cost.value } : {};
    }

    // ---- always up: the plan's {always} scene stays beside whichever scene is open
    const main = h("div.live-main", frame);
    const alwaysKey = `liveAlwaysShut:${sid}`;
    let alwaysBox = null, alwaysFrame = null;
    if (st.always) {
      alwaysFrame = h("iframe.live-scene", { sandbox: "allow-same-origin", title: "Always up" });
      followTheme(alwaysFrame);
      alwaysFrame.addEventListener("load", () => wireLinks(alwaysFrame.contentDocument));
      const toggle = h("button.live-always-toggle", { type: "button", onclick: () => { store.set(alwaysKey, !store.get(alwaysKey, false)); drawAlways(); } });
      alwaysBox = h("div.live-always", toggle, alwaysFrame);
      const drawAlways = () => {
        const shut = store.get(alwaysKey, false);
        alwaysBox.classList.toggle("shut", shut);
        alwaysBox.parentElement?.classList.toggle("always-shut", shut);
        toggle.setAttribute("aria-expanded", !shut);
        toggle.title = shut ? "Show the Always up column" : "Hide the Always up column";
        clear(toggle, icon(shut ? "left" : "right"), shut ? h("span", "Always up") : null);
      };
      alwaysBox.draw = drawAlways;
    }
    const loadAlways = async () => { if (alwaysFrame) alwaysFrame.srcdoc = themedNotes(await api.live_scene(sid, "always")); };

    // ---- rearrange: the open scene as blocks, saved to the plan as you go
    let editor = null, planVersion = null, saveTimer = null, unsaved = null, saving = Promise.resolve();
    // one save at a time, so a slow save that fails can't put older text back over a newer one
    const saveEdit = () => (saving = saving.catch(() => {}).then(saveNow));
    async function saveNow() {
      clearTimeout(saveTimer);
      if (unsaved == null) return;
      const text = unsaved;
      unsaved = null;
      let r;
      try { r = await api.save_plan(sid, text, planVersion); } catch (e) {
        unsaved ??= text;       // kept for the next try, unless something newer was typed meanwhile
        throw e;
      }
      if (r.conflict) toast("Not saved", "plan.md changed outside Lore Studio, so your edits went to plan.unsaved.md.", "warn", "alert", 0);
      planVersion = r.version;
    }
    async function openEditor() {
      const sc = st.scenes[idx()];
      if (!sc) return;
      try {
        const p = await api.plan(sid);
        planVersion = p.version;
        unsaved = null;
        const n = p.scenes.findIndex((x) => x.id === sc.id);
        if (n < 0) return toast("This scene isn't in the plan any more", "Open the plan to edit it.", "warn", "alert");
        editor = blockEditor({ text: p.text, sid, vault: true, addImage: (d) => api.add_plan_image(sid, d), onlyScene: n,
          onChange: (t) => { unsaved = t; clearTimeout(saveTimer); saveTimer = setTimeout(() => saveEdit().catch(toastError), 600); } });
        clear(main, editor.el);
        clear(rearrangeBtn, icon("check"), "Done");
      } catch (e) { toastError(e); }
    }
    async function closeEditor() {
      if (!editor) return true;
      // a save that failed leaves the editor open, so the edits are still there to save again
      try { await saveEdit(); } catch (e) { toastError(e); return false; }
      editor.destroy();
      editor = null;
      clear(main, frame);
      clear(rearrangeBtn, icon("move"), "Rearrange");
      st = await api.live_state(sid);
      drawSide();
      loadScene();
      loadAlways();
      return true;
    }
    ctx.onLeave(() => { saveEdit().catch(toastError); editor?.destroy(); });

    async function loadScene() {
      const sc = st.scenes[idx()];
      title.lastChild.textContent = sc ? sc.title : "No plan";
      drawDoneBtn();
      nextBtn.disabled = idx() >= st.scenes.length - 1;
      prevBtn.disabled = idx() <= 0;
      if (!sc) return;
      frame.srcdoc = themedNotes(await api.live_scene(sid, sc.id));
      frame.onload = () => {
        const doc = frame.contentDocument;
        npc.setScene(doc.body?.innerText || "");
        wireLinks(doc);
        fpanel.refresh();
        // each column folds down to a strip with its title, and stays that way for this scene
        const colsKey = `liveColsShut:${sid}`;
        doc.querySelectorAll(".cols > .col").forEach((col, i) => {
          col.dataset.name = col.querySelector(":scope > .col-title")?.textContent || `Column ${i + 1}`;
          const fold = doc.createElement("button");
          fold.className = "colbtn";
          const draw = () => {
            const shut = ((store.get(colsKey, {})[sc.id]) || []).includes(i);
            col.classList.toggle("shut", shut);
            fold.textContent = shut ? "+" : "\u2212";
            fold.title = `${shut ? "Show" : "Hide"} ${col.dataset.name}`;
            fold.setAttribute("aria-expanded", !shut);
          };
          fold.addEventListener("click", (e) => {
            e.stopPropagation();
            const all = store.get(colsKey, {}), mine = new Set(all[sc.id] || []);
            if (!mine.delete(i)) mine.add(i);
            store.set(colsKey, { ...all, [sc.id]: [...mine] });
            draw();
          });
          col.prepend(fold);
          draw();
        });
        const items = [...doc.querySelectorAll(".gm li")];
        const done = new Set((st.live.ticks || {})[sc.id] || []);
        // each beat gets its own tick box, so clicking the text (to read, or open a menu) never ticks it
        items.forEach((li, i) => {
          if (done.has(i)) li.classList.add("done");
          const box = doc.createElement("button");
          box.className = "tickbox";
          box.title = "Tick off";
          box.setAttribute("aria-label", "Tick off");
          li.prepend(box);
          box.addEventListener("click", async (e) => {
            e.stopPropagation();
            li.classList.toggle("done");
            const now = items.map((x, k) => (x.classList.contains("done") ? k : -1)).filter((k) => k >= 0);
            const texts = items.filter((x) => x.classList.contains("done")).map((x) => x.textContent.split("\n")[0].trim().slice(0, 200));
            st.live.ticks = { ...(st.live.ticks || {}), [sc.id]: now };
            try { await api.live_update(sid, { ticks: { [sc.id]: now }, ticked_text: { [sc.id]: texts } }); } catch (err) { toastError(err); }
          });
        });
      };
    }
    async function go(id, chapter = false) {
      try {
        if (!await closeEditor()) return;
        st.live = await api.live_update(sid, { current: id });
        drawSide();
        loadScene();
        const sc = st.scenes.find((x) => x.id === id);
        if (chapter && st.recording && sc) api.obs_chapter(sid, sc.title).catch(() => {});
      } catch (e) { toastError(e); }
    }

    // ---- scratchpad
    const notesList = h("div.live-notes");
    const drawNotes = () => clear(notesList, (st.live.notes || []).slice().reverse().map((n, ri) => {
      const i = st.live.notes.length - 1 - ri;
      return h("div.live-note", h("span.mono.tiny.faint", n.rec || n.time), h("span.grow", n.text),
        h("button.linkish.danger", { title: "Delete", onclick: async () => { st.live = await api.delete_live_note(sid, i).catch(toastError) || st.live; drawNotes(); } }, "✕"));
    }));
    drawNotes();
    const noteIn = h("input.input", { placeholder: "Quick note… (Enter)", onkeydown: async (e) => {
      if (e.key !== "Enter" || !noteIn.value.trim()) return;
      const sc = st.scenes[idx()];
      try { st.live = await api.live_note(sid, noteIn.value, sc?.title || ""); noteIn.value = ""; drawNotes(); } catch (err) { toastError(err); }
    } });

    // ---- lookup
    const lookResults = h("div.live-look");
    const names = await ctx.linkNames();
    const saveLive = async (patch) => { st.live = await api.live_update(sid, patch); };
    const npc = npcCards(ctx, { sid, live: () => st.live, names, open: (id) => showPage(id), save: saveLive });
    const tables = tablesCard(ctx, { live: () => st.live, save: saveLive,
      note: async (text) => { const sc = st.scenes[idx()]; st.live = await api.live_note(sid, text, sc?.title || ""); drawNotes(); } });
    const lookIn = h("input.input", { placeholder: "Look up a name or #tag…", oninput: () => { clearTimeout(lookIn._t); lookIn._t = setTimeout(look, 200); } });
    async function look() {
      const q = lookIn.value.trim();
      if (!q) return clear(lookResults);
      const hits = await api.search(q).catch(() => []);
      clear(lookResults, hits.filter((x) => x.kind === "page").slice(0, 6).map((x) => h("button.linkrow", { onclick: () => showPage(x.id) }, icon("book"), h("span", x.title))));
    }
    async function showPage(id) {
      try {
        const p = await api.lore_page(id);
        clear(lookResults,
          h("div.row.nowrap", h("b.grow", p.meta.title), h("button.linkish", { onclick: () => ctx.go("lore", { id }) }, "Open"), h("button.linkish", { title: "Clear", onclick: () => { lookIn.value = ""; clear(lookResults); } }, "✕")),
          h("div.live-page-body", render(p.body, { autoLink: true, linkNames: names, selfId: id })));
      } catch (e) { toastError(e); }
    }

    root.append(
      h("div.live-bar", prevBtn, title, st.has_plan ? rearrangeBtn : null, doneSlot, recBtn, nextBtn),
      st.has_plan
        ? h("div.live-grid", { class: alwaysBox ? "has-always" : "" },
          main,
          alwaysBox,
          h("div.stack.live-aside",
            fpanel.el,
            npc.el,
            sessionHandouts,
            liveEncounters,
            liveBoards,
            liveWorldCard(),
            clocksCard(api.clocks()),
            card({ title: "Scratchpad" }, noteIn, h("p.tiny.faint", { style: { margin: "var(--s2) 0 var(--s2)" } }, st.recording ? "Notes are timestamped and go into the recap draft." : "Notes go into the recap draft."), notesList),
            tables.el,
            card({ title: "Look up" }, lookIn, lookResults)))
        : card(null, empty("scroll", "This session has no plan yet", st.has_html ? "Turn its HTML notes into a plan to run it here." : "Write a plan first, then run it from here.",
          btn("Open the plan", { icon: "edit", kind: "primary", onclick: () => ctx.go("sessions", { id: sid, tab: "notes" }) }))));
    if (st.has_plan) loadScene();
    alwaysBox?.draw();
    loadAlways();
    document.addEventListener("keydown", keys);
    ctx.onLeave(() => document.removeEventListener("keydown", keys));
    function keys(e) {
      if (e.target.closest("input, textarea, select, .be, .be-menu")) return;
      if (e.key === "ArrowRight" || e.key === "PageDown") { e.preventDefault(); nextBtn.click(); }
      if (e.key === "ArrowLeft" || e.key === "PageUp") { e.preventDefault(); prevBtn.click(); }
      if (e.key === "n") { e.preventDefault(); noteIn.focus(); }
      if (e.key === "/") { e.preventDefault(); lookIn.focus(); }
    }
    store.set("liveSession", sid);
  },
};
