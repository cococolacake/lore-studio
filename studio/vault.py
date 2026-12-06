"""The GM vault: GM-only lore pages for NPCs, items and shops that session plans point at.

A vault entry is an ordinary lore page under "GM Vault/", so search, links, tags and the graph all see it,
and the player lore book never does (the folder is GM-only). What makes it an entry is its frontmatter:

    vault: npc                         npc, item, shop or blank
    about: Characters/John Doe         optional: the player page this is the GM's side of
    look, voice, persona, wants, secret          (npc)
    rarity, price, properties                    (item)
    owner, restocks                              (shop)

A shop's stock is the list in its body: "- Potion of Healing | 50 gp | 3" (name | price | how many are left;
no number means plenty). Sales are noted under "## Sold".

A plan points at an entry with a :::vault block. Lines inside it change a field for that session only:

    :::vault GM Vault/NPCs/John Doe
    voice: Hoarse, hiding his accent
    :::
"""
import re

from . import claude, frontmatter, maps, recaps
from .campaign import CampaignError

ROOT = "GM Vault"
# kind: (folder, its fields in the order they're shown)
KINDS = {"npc": ("NPCs", ("look", "voice", "persona", "wants", "secret")), "item": ("Items", ("rarity", "price", "properties")),
         "shop": ("Shops", ("owner",)), "blank": ("", ())}
NAMES = {"npc": "NPC", "item": "Item", "shop": "Shop", "blank": "Note"}
REF = re.compile(r"^:::[ \t]*vault[ \t]+(.+?)[ \t]*\n((?:(?!:::).*\n)*?):::[ \t]*$", re.M)
STOCK = re.compile(r"^\s*[-*]\s+(.+)$")
SOLD = "## Sold"


def _one_line(v):
    return " ".join(str(v or "").split())


def ensure(camp):
    """The vault's folder, made the first time it's needed. GM-only, so the player lore book leaves all of it out."""
    if not (camp.lore / ROOT / "index.md").exists():
        camp.write_page(f"{ROOT}/index", {"title": ROOT, "visibility": "gm"},
                        "Your side of the campaign: NPCs, items and shops to drop into session plans. Players never see this folder.\n")


def _read(camp, pid):
    meta, body = frontmatter.parse(camp._page_path(pid).read_text(encoding="utf-8", errors="replace"))
    return meta, body.replace("\r\n", "\n")


def _stock(body):
    """(stock, sold) from a shop's body: the list before "## Sold", and the lines under it."""
    head, _, sold = body.partition(SOLD)
    stock = []
    for ln in head.split("\n"):
        m = STOCK.match(ln)
        if m:
            name, price, qty = ([x.strip() for x in m.group(1).split("|")] + ["", ""])[:3]
            stock.append({"name": name, "price": price, "qty": int(qty) if qty.isdigit() else None})
    return stock, [m.group(1).strip() for m in map(STOCK.match, sold.split("\n")) if m]


def _notes(body):
    """A shop's body without its stock list and sales."""
    return "\n".join(ln for ln in body.partition(SOLD)[0].split("\n") if not STOCK.match(ln)).strip()


def _shop_body(notes, stock, sold):
    rows = [" | ".join(x for x in [_one_line(s["name"]), _one_line(s.get("price")), "" if s.get("qty") is None else str(s["qty"])]).rstrip(" |")
            for s in stock if _one_line(s.get("name"))]
    return "\n\n".join(x for x in [notes.strip(), "\n".join(f"- {r}" for r in rows), "\n".join([SOLD, *(f"- {x}" for x in sold)]) if sold else ""] if x) + "\n"


def entry(camp, pid):
    try:
        meta, body = _read(camp, pid)
    except (OSError, CampaignError):
        return None
    kind = meta.get("vault") if meta.get("vault") in KINDS else "blank"
    about = str(meta.get("about") or "")
    out = {"id": pid, "title": str(meta.get("title") or pid.rsplit("/", 1)[-1]), "kind": kind, "about": about,
           "about_title": camp._title_of(about) if about else "",
           "fields": {k: _one_line(meta.get(k)) for k in KINDS[kind][1]}, "notes": body.strip()}
    if kind == "shop":
        stock, sold = _stock(body)
        owner = out["fields"]["owner"]
        out.update({"stock": stock, "sold": sold, "restocks": bool(meta.get("restocks")), "notes": _notes(body),
                    "maps": sorted({p["name"] for p in maps.pins_for_page(camp, pid)}),
                    "owner_title": camp._title_of(owner) if owner and (camp.lore / (owner + ".md")).exists() else owner})
    return out


def entries(camp):
    return [e for e in (entry(camp, p["id"]) for p in camp.pages() if p["id"].startswith(ROOT + "/") and not p["id"].endswith("/index")) if e]


def for_page(camp, pid):
    """The vault's entries about a player page, for the GM-only panel on that page."""
    return [e for e in entries(camp) if e["about"] == pid]


def save(camp, data):
    """Create or update an entry from {id?, kind, title, about, fields, notes, stock?, restocks?}. Returns it."""
    kind = data.get("kind") if data.get("kind") in KINDS else "blank"
    title = _one_line(data.get("title"))
    pid = data.get("id")
    if pid:
        meta, body = _read(camp, pid)
    else:
        ensure(camp)
        folder = KINDS[kind][0]
        if folder and not (camp.lore / ROOT / folder / "index.md").exists():
            camp.write_page(f"{ROOT}/{folder}/index", {"title": folder, "visibility": "gm"}, "")
        pid = camp.create_page(f"{ROOT}/{folder}/index" if folder else f"{ROOT}/index", title)["id"]
        meta, body = {"tags": ["npc"]} if kind == "npc" else {}, ""
    meta = {**meta, "title": title or meta.get("title"), "visibility": "gm", "vault": kind, "about": _one_line(data.get("about"))}
    for k in KINDS[kind][1]:
        meta[k] = _one_line((data.get("fields") or {}).get(k))
    notes = str(data.get("notes") or "").replace("\r\n", "\n")
    if kind == "shop":
        meta["restocks"] = bool(data.get("restocks")) or None
        body = _shop_body(notes, data.get("stock") or [], _stock(body)[1])
    else:
        body = notes.strip() + "\n" if notes.strip() else ""
    camp.write_page(pid, meta, body)
    return entry(camp, pid)


def sell(camp, pid, item, session=""):
    """One of an item sold. A shop that restocks keeps its numbers; either way the sale is noted."""
    meta, body = _read(camp, pid)
    stock, sold = _stock(body)
    row = next((s for s in stock if s["name"] == item), None)
    if not row:
        raise CampaignError(f"{item} isn't in this shop's stock.")
    if row["qty"] == 0:
        raise CampaignError(f"{item} is sold out.")
    if row["qty"] is not None and not meta.get("restocks"):
        row["qty"] -= 1
    sold.append(f"{session}: sold {item}" if session else f"Sold {item}")
    camp.write_page(pid, meta, _shop_body(_notes(body), stock, sold))
    return entry(camp, pid)


# ---- in session plans ---------------------------------------------------------------------

def _tweaks(body, kind):
    out = {}
    for ln in body.split("\n"):
        key, sep, value = ln.partition(":")
        if sep and key.strip().lower() in KINDS[kind][1] and value.strip():
            out[key.strip().lower()] = value.strip()
    return out


def uses(camp, pid):
    """[(session, the :::vault block's inner lines)] for each session whose plan points at this entry, in session order."""
    out = []
    for s in camp.sessions():
        f = s["dir"] / "plan.md"
        if not f.is_file():
            continue
        for m in REF.finditer(f.read_text(encoding="utf-8", errors="replace").replace("\r\n", "\n")):
            if m.group(1) == pid:
                out.append((s, m.group(2)))
                break
    return out


def session_label(s):
    return f"Session {s['number']}" if s.get("number") is not None else s["title"]


def ref_block(camp, sid, pid):
    """The :::vault block to drop into a session's plan. Changes made for the latest earlier session carry over."""
    ids = [s["id"] for s in camp.sessions()]
    earlier = [body for s, body in uses(camp, pid) if sid not in ids or ids.index(s["id"]) < ids.index(sid)]
    return f":::vault {pid}\n{earlier[-1] if earlier else ''}:::\n"


def expand(camp, text, sid=None):
    """A plan with each :::vault block swapped for the card it stands for, ready to render.
    A shop's card says which other sessions went there, so you know the party has been before."""
    def card(m):
        e = entry(camp, m.group(1).strip())
        if not e:
            return f":::card {m.group(1).strip().rsplit('/', 1)[-1]} | Not in the vault any more\n:::"
        fields = {**e["fields"], **_tweaks(m.group(2), e["kind"])}
        if e["kind"] == "shop":
            fields["owner"] = e["owner_title"] if fields["owner"] == e["fields"]["owner"] else fields["owner"]
        lines = [f"{k.capitalize()}: {v}" for k, v in fields.items() if v]
        if e["kind"] == "shop":
            been = [session_label(s) for s, _ in uses(camp, e["id"]) if s["id"] != sid]
            lines += [f"Where: {', '.join(e['maps'])}"] if e["maps"] else []
            lines += [f"Visited: {', '.join(been)}"] if been else []
            lines += [f"- {s['name']} | {s['price']} | {'' if s['qty'] is None else s['qty']}" for s in e["stock"]]
        elif e["notes"]:
            lines += ["", e["notes"]]
        return "\n".join([f":::card {e['title'].replace('|', '/')} | {NAMES[e['kind']]} | {e['id']}", *lines, ":::"])
    return REF.sub(card, text.replace("\r\n", "\n"))


# ---- drafting with AI ---------------------------------------------------------------------

DRAFT_TOOL = {
    "name": "fill_entry",
    "description": "Fill in a GM's vault entry.",
    "input_schema": {"type": "object", "properties": {
        "fields": {"type": "object", "description": "One short line per field asked for", "additionalProperties": {"type": "string"}},
        "stock": {"type": "array", "description": "For a shop: what it sells", "items": {"type": "object", "properties": {
            "name": {"type": "string"}, "price": {"type": "string"}, "qty": {"type": "integer"}}, "required": ["name", "price"]}}},
        "required": ["fields"]},
}

DRAFT_TASK = """Draft a game master's private notes for the {kind} “{title}” in the tabletop campaign “{name}”.

{known}

Fill in these fields, one short line each, in the plain words a GM can read at a glance mid-session: {fields}.
{stock}Stay true to what the lore above says, and invent only what it leaves open. Call fill_entry once."""


def draft(camp, kind, title, about="", opener=None):
    """Claude or a local model drafts an entry's fields (and a shop's stock) from the player page it's about and matching lore."""
    kind = kind if kind in KINDS and kind != "blank" else "npc"
    pages = recaps.relevant_pages(camp, title, False)[:6]
    if about and (camp.lore / (about + ".md")).exists():
        page = camp.read_page(about)
        pages = [(page["meta"]["title"], page["body"]), *[p for p in pages if p[0] != page["meta"]["title"]]]
    known = "\n\n".join(f"<page title=\"{t}\">\n{b[:3000]}\n</page>" for t, b in pages) or "(Nothing is written about it yet.)"
    resp = claude.message(claude.current_model(), ["You help a game master prepare. Be concrete and brief."],
                          [{"role": "user", "content": DRAFT_TASK.format(
                              kind=NAMES[kind].lower() if kind != "npc" else "NPC", title=title, name=camp.name, known=known, fields=", ".join(KINDS[kind][1]),
                              stock="Also list 4 to 8 things it sells, with prices in gp and how many are in stock.\n" if kind == "shop" else "")}],
                          max_tokens=1200, tools=[DRAFT_TOOL], tool_choice={"type": "tool", "name": "fill_entry"}, opener=opener)
    out = claude.tool_input(resp, "fill_entry") or {}
    fields = {k: _one_line(v) for k, v in (out.get("fields") or {}).items() if k in KINDS[kind][1]}
    stock = [{"name": _one_line(s.get("name")), "price": _one_line(s.get("price")), "qty": s.get("qty") if isinstance(s.get("qty"), int) else None}
             for s in out.get("stock") or [] if isinstance(s, dict)] if kind == "shop" else []
    return {"fields": fields, "stock": stock}
