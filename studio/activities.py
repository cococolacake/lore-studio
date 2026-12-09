"""Foundry activities: a stat block action as the dnd5e attack, save and utility activities its text describes."""
import hashlib
import re

from . import combatsim as S

CONDITIONS = ("blinded", "charmed", "deafened", "frightened", "grappled", "incapacitated", "paralyzed", "petrified", "poisoned",
              "prone", "restrained", "stunned", "unconscious")
_ANY = "|".join(CONDITIONS)
_COND = re.compile(rf"\b(?:is|be|becomes?|falls?)\s+(?:knocked\s+)?({_ANY})(?:\s+and\s+(?:be\s+)?({_ANY}))?", re.I)
_ATTACK = re.compile(r"\b(melee|ranged)(?: or (?:melee|ranged))? (weapon|spell) attack", re.I)
_REACH = re.compile(r"\breach (\d+) ?(?:ft|feet)", re.I)
_RANGE = re.compile(r"\brange (\d+)(?:/(\d+))? ?(?:ft|feet)", re.I)
_FT = r"[- ](?:foot|feet|ft\.?)"
_AREAS = (("line", re.compile(rf"(\d+){_FT}(?:[- ]long)? line(?: that is (\d+){_FT} wide)?", re.I)),
          ("cone", re.compile(rf"(\d+){_FT} cone", re.I)),
          ("radius", re.compile(rf"(\d+){_FT}[- ]radius", re.I)),
          ("cube", re.compile(rf"(\d+){_FT} cube", re.I)))


def fingerprint(section, a):
    """Changes when a feature's name, text or section does, so an update can leave untouched features alone."""
    return hashlib.sha1(f"{section}\n{a['name']}\n{a['desc']}".encode()).hexdigest()[:16]


def _part(dice, kind):
    types = [kind] if kind in S.DAMAGE_TYPES else []
    if len(dice.dice) == 1 and dice.dice[0][0] > 0:
        n, die = dice.dice[0]
        return {"number": n, "denomination": die, "bonus": str(dice.flat) if dice.flat else "", "types": types}
    terms = [f"{n}d{die}" for n, die in dice.dice] + ([str(dice.flat)] if dice.flat or not dice.dice else [])
    return {"custom": {"enabled": True, "formula": " + ".join(terms).replace("+ -", "- ")}, "types": types}


def _conditions(desc, save):
    """Conditions a failed save gives. They usually follow the save ("... saving throw or fall prone"); some wordings
    put them first ("is poisoned ... A successful DC 14 Constitution saving throw avoids the condition")."""
    m = _COND.search(desc, save.end()) or _COND.search(desc)
    return [c.lower() for c in m.groups() if c] if m else []


def _template(desc):
    for kind, rx in _AREAS:
        m = rx.search(desc)
        if m:
            return {"type": kind, "size": m.group(1), "width": (m.group(2) or "") if kind == "line" else "", "units": "ft"}
    return None


def _refer(a, others):
    """A legendary action like "She makes one Pincer attack": the action it names, read as its own."""
    desc = a["desc"].lower()
    for other in sorted(others, key=lambda x: -len(x["name"])):
        name = re.sub(r"\s*\(.*?\)\s*$", "", other["name"]).strip().lower()
        if name and re.search(rf"\b{re.escape(name)}\b", desc) and S.read_action(other):
            return other
    return None


def build(a, kind, cost, ids, others=()):
    """(activities, uses, effects) for one feature. `kind` is the activation ("action", "legendary", "lair"...),
    `ids` hands out document ids, and `others` are the actions a legendary action may refer to."""
    read = S.read_action(a)
    src = a
    if not read and kind == "legendary":
        src = _refer(a, others) or a
        read = S.read_action(src) if src is not a else None
    desc = src["desc"]
    save = S._DC_SAVE.search(desc)
    activation = {"type": kind, "value": cost}
    uses, spend = None, []
    recharge, daily = S._RECHARGE.search(a["name"]), S._PER_DAY.search(a["name"])
    if recharge or daily:
        uses = ({"max": "1", "recovery": [{"period": "recharge", "formula": recharge.group(1), "type": "recoverAll"}]}
                if recharge else {"max": daily.group(1), "recovery": [{"period": "day", "type": "recoverAll"}]})
        spend = [{"type": "itemUses", "target": "", "value": "1"}]

    def activity(kind_, **more):
        return {"_id": next(ids), "type": kind_, "activation": dict(activation), "name": "", "consumption": {"targets": list(spend)}, **more}

    effects = []
    if save:
        effects = [{"_id": next(ids), "name": c.capitalize(), "statuses": [c], "transfer": False,
                    "img": f"systems/dnd5e/icons/svg/statuses/{c}.svg"} for c in _conditions(desc, save)]
    made = []
    if read and read["kind"] == "attack":
        how = _ATTACK.search(desc)
        reach, far = _REACH.search(desc), _RANGE.search(desc)
        ranged = bool(how and how.group(1).lower() == "ranged") or bool(far and not reach)
        made.append(activity("attack",
                             attack={"ability": "none", "bonus": str(read["to_hit"]), "flat": True,
                                     "type": {"value": "ranged" if ranged else "melee", "classification": (how.group(2).lower() if how else "weapon")}},
                             damage={"includeBase": False, "parts": [_part(d, t) for d, t in read["damage"]]},
                             range=({"value": far.group(1), "long": far.group(2) or "", "units": "ft"} if ranged and far
                                    else {"value": reach.group(1) if reach else "5", "units": "ft"})))
        rider = read["rider"] or {}
        if save and (rider.get("damage") or effects):
            made.append(_save(activity, save, rider.get("damage") or [], bool(S._HALF.search(desc)), effects, None))
            # Midi-QOL rolls an attack's "other activity" after a hit; dnd5e alone ignores the field
            made[0]["otherActivityId"] = made[1]["_id"]
    elif save and (read or effects):
        made.append(_save(activity, save, read["damage"] if read else [], bool(S._HALF.search(desc)), effects, _template(desc)))
    else:
        made.append(activity("utility"))
    return {x["_id"]: x for x in made}, uses, effects


def _save(activity, save, damage, half, effects, template):
    out = activity("save", save={"ability": [S.ABIL_WORD[save.group(2).lower()]], "dc": {"calculation": "", "formula": save.group(1)}},
                   damage={"onSave": "half" if half else "none", "parts": [_part(d, t) for d, t in damage]},
                   effects=[{"_id": e["_id"]} for e in effects])
    if template:
        out["target"] = {"template": template}
    return out
