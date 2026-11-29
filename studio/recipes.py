"""Crafting recipe pages (type: recipes) and what the Fabricate module in Foundry needs to build them.

    ## Potion of Healing
    Makes: 1 Potion of Healing
    Needs: 2 Healing Herb, 1 Empty Vial, 25 gp
    Tools: Alchemist's Supplies
    Check: Moderate

    Any other text is the recipe's description.
"""
import re

from .util import read_json, write_json

COINS = ("cp", "sp", "ep", "gp", "pp")
_KEY = re.compile(r"^(makes|needs|tools|check)[ \t]*:[ \t]*(.*)$", re.I)
_AMOUNT = re.compile(r"^(\d+)\s*[x×]?\s+(.+)$", re.I)


def is_recipe_page(meta):
    return str(meta.get("type") or "").strip().lower() == "recipes"


def _amounts(text):
    out = []
    for part in text.split(","):
        part = part.strip()
        if not part:
            continue
        m = _AMOUNT.match(part)
        out.append({"qty": int(m.group(1)), "name": m.group(2).strip()} if m else {"qty": 1, "name": part})
    return [a for a in out if a["qty"] > 0]


def parse(body):
    """Every `## Name` section of a recipe page, in order."""
    recipes = []
    cur = None
    for line in (body or "").splitlines():
        if line.startswith("## "):
            cur = {"name": line[3:].strip(), "makes": [], "needs": [], "tools": [], "check": "", "text": []}
            if cur["name"]:
                recipes.append(cur)
            continue
        if cur is None:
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
    return recipes


def currency_unit(name, units):
    """The Fabricate currency unit a `Needs` name means, matched on its id, abbreviation or label."""
    want = name.strip().lower()
    for u in units:
        if want in {str(n).strip().lower() for n in u.get("names", []) if n}:
            return u
    return None


def split_needs(recipe, units):
    """(item ingredients, currency costs, coin names Fabricate has no unit for)."""
    items, coins, missing = [], [], []
    for n in recipe["needs"]:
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
