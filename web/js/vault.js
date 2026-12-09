// The GM vault's form: making or changing an NPC, an item or a shop. The entries are GM-only lore pages (studio/vault.py).
import { api } from "./api.js";
import { h, btn, clear, modal, toast, toastError } from "./dom.js";
import { icon } from "./icons.js";
import { AI, aiOff, aiReady, aiSetupHint } from "./ai.js";

export const VAULT_KINDS = { npc: ["NPC", "users"], item: ["Item", "box"], shop: ["Shop", "key"], place: ["Place", "flag"], faction: ["Faction", "star"], blank: ["Note", "feather"] };
export const VAULT_FIELDS = {
  npc: [["look", "Look", "Tall, grey braid, ink-stained fingers"], ["voice", "Voice", "Slow, never finishes a sentence"],
    ["persona", "Persona", "Nosy, kind, hates being interrupted"], ["wants", "Wants", "To get the bridge rebuilt before winter"], ["secret", "Secret", "Only you see this"]],
  item: [["rarity", "Rarity", "Uncommon"], ["price", "Price", "50 gp"], ["properties", "Properties", "Finesse, light"]],
  shop: [["owner", "Owner", "Who runs it"]],
  place: [["look", "Look", "Low beams, pipe smoke, a fire that's always lit"], ["who", "Who's here", "The owner, two dockhands, a stranger in the corner"], ["secret", "Secret", "Only you see this"]],
  faction: [["wants", "Wants", "Control of the river trade"], ["leader", "Leader", "Who gives the orders"], ["secret", "Secret", "Only you see this"]],
  blank: [],
};

/** The form for a new entry ({kind}) or an existing one. Resolves to the saved entry, or null if cancelled. */
export async function vaultForm(entry) {
  const kind = entry.kind, [kindName] = VAULT_KINDS[kind];
  const name = h("input.input", { value: entry.title || "", placeholder: { shop: "The Rusty Anchor", item: "Cloak of Many Pockets", place: "The Old Mill", faction: "The Lantern Guild" }[kind] || "John Doe" });
  // one line to start with, and it grows as you type so a long look or secret stays readable
  const grow = (ta) => { ta.style.height = "auto"; ta.style.height = ta.scrollHeight + 2 + "px"; };
  const inputs = Object.fromEntries(VAULT_FIELDS[kind].map(([k, , ph]) => {
    const ta = h("textarea.input.vault-line", { value: entry.fields?.[k] || "", placeholder: ph, rows: 1, oninput: () => grow(ta),
      onkeydown: (e) => { if (e.key === "Enter") e.preventDefault(); } });
    requestAnimationFrame(() => grow(ta));
    return [k, ta];
  }));
  const notes = h("textarea.input", { value: entry.notes || "", rows: 3, placeholder: "Anything else. Markdown works." });

  // the player page this is the GM's side of
  let about = entry.about || "";
  const aboutIn = h("input.input", { value: entry.about_title || "", placeholder: "Find a lore page…", oninput: () => { about = ""; clearTimeout(aboutIn._t); aboutIn._t = setTimeout(find, 200); } });
  const hits = h("div.live-look");
  // a new entry named like a lore page is about that page, unless you say otherwise
  const linkedNote = h("div.help");
  const titles = await api.page_titles().catch(() => []);
  const byName = (text) => {
    const low = text.trim().toLowerCase();
    return low && titles.find((p) => !p.id.startsWith("GM Vault/") && (p.title.toLowerCase() === low || p.aliases.some((a) => a.toLowerCase() === low)));
  };
  let auto = false;
  const linkByName = () => {
    if (entry.id || (about && !auto)) return;
    const hit = byName(name.value);
    auto = !!hit;
    about = hit ? hit.id : "";
    aboutIn.value = hit ? hit.title : "";
    linkedNote.textContent = hit ? `Linked to the lore page ${hit.title}, since it has the same name. Clear this box to keep them apart.` : "";
  };
  name.addEventListener("input", linkByName);
  aboutIn.addEventListener("input", () => { auto = false; linkedNote.textContent = ""; });
  if (!entry.about_title) linkByName();       // the form shown again keeps what was typed in the box
  async function find() {
    const q = aboutIn.value.trim();
    if (!q) return clear(hits);
    const found = (await api.search(q).catch(() => [])).filter((x) => x.kind === "page" && !x.id.startsWith("GM Vault/")).slice(0, 5);
    clear(hits, found.map((x) => h("button.linkrow", { type: "button", onclick: () => { about = x.id; aboutIn.value = x.title; clear(hits); } }, icon("book"), h("span", x.title))));
  }

  const rows = h("div.stack.sm");
  const stockRow = (s = {}) => {
    const row = h("div.vault-stock-row",
      h("input.input.sm", { value: s.name || "", placeholder: "Item", "aria-label": "Item" }),
      h("input.input.sm", { value: s.price || "", placeholder: "Price", "aria-label": "Price" }),
      h("input.input.sm", { value: s.qty ?? "", type: "number", min: 0, placeholder: "Plenty", "aria-label": "How many in stock", title: "How many in stock. Leave empty for plenty." }),
      btn("", { icon: "x", size: "sm", kind: "ghost", title: "Remove", onclick: () => row.remove() }));
    return row;
  };
  const setStock = (list) => clear(rows, list.map(stockRow));
  setStock(entry.stock?.length ? entry.stock : [{}]);
  const readStock = () => [...rows.children].map((r) => {
    const [n, p, q] = r.querySelectorAll("input");
    return { name: n.value.trim(), price: p.value.trim(), qty: q.value === "" ? null : Math.max(0, Math.floor(Number(q.value))) };
  }).filter((s) => s.name);
  const restocks = h("input", { type: "checkbox", checked: !!entry.restocks });

  const draftBtn = aiOff() ? null : btn("Draft", { icon: "sparkle", size: "sm", kind: "ghost", title: `${AI()} fills in the empty fields from your lore. You check them before saving.`, onclick: async () => {
    if (!aiReady()) return toast(...aiSetupHint(), "warn", "key");
    if (!name.value.trim()) return name.focus();
    draftBtn.disabled = true;
    try {
      const d = await api.vault_draft(kind, name.value.trim(), about);
      for (const [k, v] of Object.entries(d.fields)) if (inputs[k] && !inputs[k].value.trim()) { inputs[k].value = v; grow(inputs[k]); }
      if (d.stock.length && !readStock().length) setStock(d.stock);
    } catch (e) { toastError(e); }
    draftBtn.disabled = false;
  } });

  const field = (label, ...kids) => h("div.field", h("label", label), kids);
  setTimeout(() => name.focus(), 50);
  const what = kind === "npc" ? kindName : kindName.toLowerCase();
  const ok = await modal(entry.id ? `${entry.title}: ${what} in the vault` : `New ${what} in the vault`, h("div.stack",
    h("div.row.nowrap", { style: { alignItems: "flex-end" } }, h("div.grow", field("Name", name)), draftBtn),
    VAULT_FIELDS[kind].map(([k, label]) => field(label, inputs[k])),
    kind === "shop" ? field("Stock", rows, h("div.row",
      btn("Add an item", { icon: "plus", size: "sm", kind: "ghost", onclick: () => { const r = stockRow(); rows.append(r); r.querySelector("input").focus(); } }),
      h("label.check", { title: "On: every visit starts from this list. Off: what the party buys stays sold." }, restocks, "Restocks between visits"))) : null,
    field("Notes", notes),
    field("Lore page it's about (optional)", aboutIn, linkedNote, hits),
    h("p.tiny.faint", { style: { margin: 0 } }, "Kept in the GM Vault folder. Players never see it, and nothing here changes the player page.")),
  [{ label: "Cancel", kind: "ghost", value: false }, { label: "Save", kind: "primary", icon: "check", value: true }]);
  if (!ok) return null;
  // a name typed without picking a result still means that page, never the one the entry was about before
  const typedAbout = aboutIn.value.trim();
  if (typedAbout && !about) about = byName(typedAbout)?.id || "";
  const typed = { id: entry.id, kind, title: name.value, about: typedAbout ? about : "", about_title: typedAbout,
    fields: Object.fromEntries(VAULT_FIELDS[kind].map(([k]) => [k, inputs[k].value])), notes: notes.value, stock: readStock(), restocks: restocks.checked };
  if (!name.value.trim()) {
    toast("Give it a name", "", "warn", "alert", 3000);
    return vaultForm(typed);          // the form again, with everything typed so far
  }
  if (typedAbout && !about) {
    toast(`No lore page called ${typedAbout}`, "Pick one from the list, or clear the box.", "warn", "alert");
    return vaultForm(typed);
  }
  try { return await api.vault_save(typed); } catch (e) { toastError(e); return null; }
}
