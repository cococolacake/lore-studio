"""Crafting recipe pages (type: recipes) and what the Fabricate module in Foundry needs to build them.

    ## Potion of Healing
    Makes: 1 Potion of Healing
    Needs: 2 Healing Herb, 1 Empty Vial, 25 gp
    Tools: Alchemist's Supplies
    Check: Moderate

    Any other text is the recipe's description.
"""
import re

from . import frontmatter
from .util import read_json, write_json

COINS = ("cp", "sp", "ep", "gp", "pp")
_KEY = re.compile(r"^(makes|needs|tools|check)[ \t]*:[ \t]*(.*)$", re.I)
_AMOUNT = re.compile(r"^(\d+)\s*[x×]?\s+(.+)$", re.I)


def _amounts(text):
    out = []
    for part in text.split(","):
        part = part.strip()
        if not part:
            continue
        m = _AMOUNT.match(part)
        out.append({"qty": int(m.group(1)), "name": m.group(2).strip()} if m else {"qty": 1, "name": part})
    return [a for a in out if a["qty"] > 0]


def parse_page(body):
    """A recipe page as {"intro": text above the first recipe, "recipes": every `## Name` section in order}."""
    intro, recipes = [], []
    cur = None
    for line in (body or "").splitlines():
        if line.startswith("## "):
            cur = {"name": line[3:].strip(), "makes": [], "needs": [], "tools": [], "check": "", "text": []}
            if cur["name"]:
                recipes.append(cur)
            continue
        if cur is None:
            intro.append(line)
            continue
        m = _KEY.match(line.strip())
        if not m:
            cur["text"].append(line)
            continue
        key, value = m.group(1).lower(), m.group(2).strip()
        if key == "tools":
            cur["tools"] += [t.strip() for t in value.split(",") if t.strip()]
        elif key == "check":
            cur["check"] = value
        else:
            cur[key] += _amounts(value)
    for r in recipes:
        r["description"] = "\n".join(r.pop("text")).strip()
    return {"intro": "\n".join(intro).strip(), "recipes": recipes}


def parse(body):
    return parse_page(body)["recipes"]


def _amount_text(amounts):
    return ", ".join(f"{max(1, int(a.get('qty') or 1))} {a['name'].strip()}" for a in amounts if a.get("name", "").strip())


def dump(page):
    """The Markdown for {"intro", "recipes"}, in the layout parse_page reads. Empty lines are left out."""
    parts = [page["intro"].strip()] if (page.get("intro") or "").strip() else []
    for r in page.get("recipes") or []:
        name = (r.get("name") or "").strip()
        if not name:
            continue
        lines = [f"## {name}"]
        for label, text in (("Makes", _amount_text(r.get("makes") or [])), ("Needs", _amount_text(r.get("needs") or [])),
                            ("Tools", ", ".join(t.strip() for t in r.get("tools") or [] if t.strip())),
                            ("Check", (r.get("check") or "").strip())):
            if text:
                lines.append(f"{label}: {text}")
        desc = (r.get("description") or "").strip()
        parts.append("\n".join(lines) + (f"\n\n{desc}" if desc else ""))
    return "\n\n".join(parts) + "\n" if parts else ""


def currency_unit(name, units):
    """The Fabricate currency unit a `Needs` name means, matched on its id, abbreviation or label."""
    want = name.strip().lower()
    for u in units:
        if want in {str(n).strip().lower() for n in u.get("names", []) if n}:
            return u
    return None


def split_coins(amounts, units):
    """(items, coin amounts, coin names Fabricate has no unit for), for a Needs or Makes list."""
    items, coins, missing = [], [], []
    for n in amounts:
        u = currency_unit(n["name"], units)
        if u:
            coins.append({"unit": u["id"], "amount": n["qty"]})
        elif n["name"].lower() in COINS:
            missing.append(n["name"])
        else:
            items.append(n)
    return items, coins, missing


def match_tier(check, tiers):
    want = check.strip().lower()
    return next((t["id"] for t in tiers if str(t.get("name", "")).strip().lower() == want), None)


def names_in(camp):
    """Every Makes, Needs and Tools name on the campaign's recipe pages, for the form's suggestions."""
    names = set()
    for f in camp.lore.rglob("*.md"):
        meta, body = frontmatter.parse(f.read_text(encoding="utf-8", errors="replace"))
        if str(meta.get("type") or "").strip().lower() != "recipes":
            continue
        for r in parse(body):
            names.update(n["name"] for n in r["makes"] + r["needs"])
            names.update(r["tools"])
    return sorted(names, key=str.lower)


# ---- what Lore Studio remembers between sends (fabricate.json in the campaign folder) --------------------

def _state_path(camp):
    return camp.root / "fabricate.json"


def load_state(camp):
    s = read_json(_state_path(camp), {}) or {}
    return {"recipes": s.get("recipes") or {}, "picks": s.get("picks") or {}}


def save_state(camp, state):
    write_json(_state_path(camp), state)


def recipe_key(system_id, pid, name):
    return f"{system_id}::{pid}::{name}"


def pick_key(kind, name):
    # names are matched without case, so "healing herb" and "Healing Herb" share one pick
    return f"{kind}:{name.strip().lower()}"
