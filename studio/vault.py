"""The GM vault: GM-only lore pages for NPCs, items and shops that session plans point at.

A vault entry is an ordinary lore page under "GM Vault/", so search, links, tags and the graph all see it,
and the player lore book never does (the folder is GM-only). What makes it an entry is its frontmatter:

    vault: npc                         npc, item, shop or blank
    about: Characters/John Doe         optional: the player page this is the GM's side of
    look, voice, persona, wants, secret          (npc)
    rarity, price, properties                    (item)
    owner, restocks                              (shop)

A shop's stock is the list under "## Stock" in its body: "- Potion of Healing | 50 gp | 3" (name | price | how many
are left; no number means plenty). Sales are noted under "## Sold".

A plan points at an entry with a :::vault block. Lines inside it change a field for that session only:

    :::vault GM Vault/NPCs/John Doe
    voice: Hoarse, hiding his accent
    :::
"""
import re

from . import claude, frontmatter, maps, recaps
from .campaign import VAULT as ROOT, CampaignError

# kind: (folder, its fields in the order they're shown)
KINDS = {"npc": ("NPCs", ("look", "voice", "persona", "wants", "secret")), "item": ("Items", ("rarity", "price", "properties")),
         "shop": ("Shops", ("owner",)), "place": ("Places", ("look", "who", "secret")),
         "faction": ("Factions", ("wants", "leader", "secret")), "blank": ("", ())}
NAMES = {"npc": "NPC", "item": "Item", "shop": "Shop", "place": "Place", "faction": "Faction", "blank": "Note"}
REF = re.compile(r"^:::[ \t]*vault[ \t]+(.+?)[ \t]*\n((?:(?!:::).*\n)*?):::[ \t]*$", re.M)
STOCK = re.compile(r"^\s*[-*]\s+(.+)$")
STOCK_AT = re.compile(r"^## Stock[ \t]*$", re.M)
SOLD = "## Sold"
SOLD_AT = re.compile(r"^## Sold[ \t]*$", re.M)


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


def _parts(body):
    """A shop's body in three: what's above "## Sold", the sales listed under it, and anything else from there on
    (words under the heading that aren't sales, later headings), which is kept as written."""
    m = SOLD_AT.search(body)
    if not m:
        return body, [], ""
    sold, rest, lines = [], [], body[m.end():].split("\n")
    for i, ln in enumerate(lines):
        if re.match(r"^#{1,6}\s", ln):
            rest += lines[i:]
            break
        hit = STOCK.match(ln)
        if hit:
            sold.append(hit.group(1).strip())
        else:
            rest.append(ln)
    return body[:m.start()], sold, "\n".join(rest).strip()


def _head(body):
    """A shop's body above "## Sold" in two: its notes, and the rows of its stock list. The list sits under "## Stock",
    so the notes can hold lists of their own. A page from before that heading is read the old way: every list line is stock."""
    head = _parts(body)[0]
    found = list(STOCK_AT.finditer(head))
    if not found:
        lines = head.split("\n")
        return "\n".join(ln for ln in lines if not STOCK.match(ln)).strip(), [STOCK.match(ln).group(1) for ln in lines if STOCK.match(ln)]
    # the last "## Stock" is the list's; it runs to the next heading, and what's written after that is notes again
    m, rows, after, ended = found[-1], [], [], False
    for ln in head[m.end():].split("\n"):
        ended = ended or bool(re.match(r"^#{1,6}\s", ln))
        if not ended and STOCK.match(ln):
            rows.append(STOCK.match(ln).group(1))
        else:
            after.append(ln)
    return "\n".join([head[:m.start()], *after]).strip(), rows


def _stock(body):
    """(stock, sold) from a shop's body: the list under "## Stock", and the sales under "## Sold"."""
    stock = []
    for row in _head(body)[1]:
        name, price, qty = ([x.strip() for x in row.split("|")] + ["", ""])[:3]
        stock.append({"name": name, "price": price, "qty": int(qty) if re.fullmatch(r"[0-9]+", qty) else None})
    return stock, _parts(body)[1]


def _notes(body):
    """A shop's notes: its body above "## Sold", without the stock list."""
    return _head(body)[0]


def _cell(v):
    return _one_line(v).replace("|", "/")      # | is what splits a stock line


def _shop_body(notes, stock, sold, rest=""):
    rows = [" | ".join(x for x in [_cell(s["name"]), _cell(s.get("price")), "" if s.get("qty") is None else str(s["qty"])]).rstrip(" |")
            for s in stock if _cell(s.get("name"))]
    # an empty shop keeps the heading when its notes hold a list, or that list would be read back as stock
    listed = rows or any(STOCK.match(ln) for ln in notes.split("\n"))
    return "\n\n".join(x for x in [notes.strip(), "\n".join(["## Stock", *(f"- {r}" for r in rows)]) if listed else "",
                                   "\n".join([SOLD, *(f"- {x}" for x in sold)]) if sold else "", rest] if x) + "\n"


def _title(camp, pid):
    """A page's title, or None if there's no such page."""
    return next((p["title"] for p in camp.pages() if p["id"] == pid), None)


def entry(camp, pid):
    try:
        meta, body = _read(camp, pid)
    except (OSError, CampaignError):
        return None
    kind = meta.get("vault") if meta.get("vault") in KINDS else "blank"
    about = str(meta.get("about") or "")
    out = {"id": pid, "title": str(meta.get("title") or pid.rsplit("/", 1)[-1]), "kind": kind, "about": about,
           "about_title": _title(camp, about) or about,
           "fields": {k: _one_line(meta.get(k)) for k in KINDS[kind][1]}, "notes": body.strip()}
    if kind == "shop":
        stock, sold = _stock(body)
        owner = out["fields"]["owner"]
        out.update({"stock": stock, "sold": sold, "restocks": bool(meta.get("restocks")), "notes": _notes(body),
                    "maps": sorted({p["name"] for p in maps.pins_for_page(camp, pid)}),
                    "owner_title": _title(camp, owner) or owner})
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
        _, sold, rest = _parts(body)
        body = _shop_body(notes, data.get("stock") or [], sold, rest)
    else:
        body = notes.strip() + "\n" if notes.strip() else ""
    camp.write_page(pid, meta, body)
    return entry(camp, pid)


def price_cp(text):
    """A price like "50 gp" or "1,200 gp 5 sp" in copper pieces. None when it isn't coins ("a favour")."""
    worth = {"pp": 1000, "gp": 100, "ep": 50, "sp": 10, "cp": 1}
    parts = re.findall(r"(\d[\d,]*(?:\.\d+)?)\s*(pp|gp|ep|sp|cp)\b", (text or "").lower())
    left = re.sub(r"(\d[\d,]*(?:\.\d+)?)\s*(pp|gp|ep|sp|cp)\b|[\s,]|and", "", (text or "").lower())
    return round(sum(float(n.replace(",", "")) * worth[c] for n, c in parts)) if parts and not left else None


def _left(row, sold, labels, restocks):
    """How many of an item can still be bought. A shop that restocks starts each session full, so only this session's sales count."""
    if row["qty"] is None:
        return None
    return max(0, row["qty"] - sum(sold.count(f"{x}: sold {row['name']}") for x in labels)) if restocks else row["qty"]


def sell(camp, pid, item, labels=()):
    """One of an item sold, and noted under "## Sold". A shop that restocks keeps the number on its page
    and is back to it next session; any other shop has one fewer for good. labels is the session's sale_labels,
    or nothing for a sale outside a session. Returns the entry, with "left"."""
    meta, body = _read(camp, pid)
    if meta.get("vault") != "shop":
        raise CampaignError("Only a shop sells things.")
    stock, sold = _stock(body)
    row = next((s for s in stock if s["name"] == item), None)
    if not row:
        raise CampaignError(f"{item} isn't in this shop's stock.")
    restocks = bool(meta.get("restocks"))
    if _left(row, sold, labels, restocks) == 0:
        raise CampaignError(f"{item} is sold out.")
    if row["qty"] is not None and not restocks:
        row["qty"] -= 1
    sold.append(f"{labels[0]}: sold {item}" if labels else f"Sold {item}")
    camp.write_page(pid, meta, _shop_body(_notes(body), stock, sold, _parts(body)[2]))
    return {**entry(camp, pid), "left": _left(row, sold, labels, restocks)}


def put_back(camp, pid, labels=(), item=None):
    """Take back this session's sales of one item (the latest one), or of everything when no item is named.
    A shop that doesn't restock gets the stock back too. With no sale to take back, one is simply added to the stock."""
    meta, body = _read(camp, pid)
    if meta.get("vault") != "shop":
        raise CampaignError("Only a shop has stock.")
    stock, sold = _stock(body)
    mine = [i for i, x in enumerate(sold) if any(x.startswith(f"{y}: sold ") and (item is None or x == f"{y}: sold {item}") for y in labels)]
    undo = mine if item is None else mine[-1:]
    back = [sold[i].split(": sold ", 1)[1] for i in undo] or ([item] if item else [])
    sold = [x for i, x in enumerate(sold) if i not in undo]
    if not meta.get("restocks"):
        for row in stock:
            if row["qty"] is not None:
                row["qty"] += back.count(row["name"])
    camp.write_page(pid, meta, _shop_body(_notes(body), stock, sold, _parts(body)[2]))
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


def sale_labels(camp, sid):
    """What a session's sales are noted under, the one to write first: its label, or its label with its id when an
    earlier session has the same label, so two sessions never share sales. The earliest keeps the plain label,
    so a sale noted before the second session existed stays its own. Nothing when there's no such session."""
    sessions = camp.sessions()
    s = next((x for x in sessions if x["id"] == sid), None)
    if not s:
        return []
    label = session_label(s)
    own = f"{label} ({sid})"
    return [label, own] if next(x["id"] for x in sessions if session_label(x) == label) == sid else [own]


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
        lines = [f"{k.capitalize()}: {v}" for k, v in fields.items() if v]   # a blank line then ends the card's facts
        if e["kind"] == "shop":
            been = [session_label(s) for s, _ in uses(camp, e["id"]) if s["id"] != sid]
            lines += [f"Where: {', '.join(e['maps'])}"] if e["maps"] else []
            lines += [f"Visited: {', '.join(been)}"] if been else []
            here = sale_labels(camp, sid)
            sold = [x.split(": sold ", 1)[1] for x in e["sold"] if any(x.startswith(y + ": sold ") for y in here)]
            lines += ["Sold: " + ", ".join(f"{n} ×{sold.count(n)}" if sold.count(n) > 1 else n for n in dict.fromkeys(sold))] if sold else []
            left = [_left(s, e["sold"], here, e["restocks"]) for s in e["stock"]]
            lines += [f"- {s['name']} | {s['price']} | {'' if n is None else n}" for s, n in zip(e["stock"], left)]
        elif e["notes"]:
            # the notes sit inside a scene: a heading of theirs mustn't start a new one, and a fence mustn't close the card
            lines += ["", *(re.sub(r"^#{1,2}\s", "### ", ln) for ln in e["notes"].split("\n") if not ln.startswith(":::"))]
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
    if _title(camp, about):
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
