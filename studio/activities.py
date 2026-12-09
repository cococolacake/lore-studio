"""Foundry activities: a stat block action as the dnd5e attack, save and utility activities its text describes."""
import hashlib
import re

from . import combatsim as S

CONDITIONS = ("blinded", "charmed", "deafened", "frightened", "grappled", "incapacitated", "paralyzed", "petrified", "poisoned",
              "prone", "restrained", "stunned", "unconscious")
_ANY = "|".join(CONDITIONS)
_COND = re.compile(rf"\b(?:is|be|becomes?|falls?)\s+(?:knocked\s+|magically\s+)?({_ANY})(?:\s+and\s+(?:be\s+)?({_ANY}))?", re.I)
# the subject of the clause, not "each creature within 10 ft. of the dragon must ..."
_SAVER = re.compile(r"(?:^|[,;:.]\s+)(?:then\s+)?the ([\w'-]+(?: [\w'-]+)?) must (?:succeed|make)\b[^.]*$", re.I)
_ATTACK = re.compile(r"\b(melee|ranged)(?: or (?:melee|ranged))? (weapon|spell) attack", re.I)
_REACH = re.compile(r"\breach (\d+) ?(?:ft|feet)", re.I)
_RANGE = re.compile(r"\brange (\d+)(?:/\d+)? ?(?:ft|feet)", re.I)
_FT = r"[- ](?:foot|feet|ft\.?)"
_AREAS = (("line", re.compile(rf"(\d+){_FT}(?:[- ]long)? line(?: that is (\d+){_FT} wide)?", re.I)),
          ("line", re.compile(rf"line that is (\d+){_FT} long(?: and (\d+){_FT} wide)?", re.I)),
          ("cone", re.compile(rf"(\d+){_FT} cone", re.I)),
          # dnd5e's "radius" is stuck to the creature using it; a sphere can be placed anywhere, so only use radius when the text says so
          ("radius", re.compile(rf"(\d+){_FT}[- ]radius (?:centered on|around) (?:it|him|her|them|itself|the \w+)\b", re.I)),
          ("sphere", re.compile(rf"(\d+){_FT}[- ]radius", re.I)),
          ("cube", re.compile(rf"(\d+){_FT} cube", re.I)))


def fingerprint(section, a, named=None):
    """Changes when a feature's name, text or section does (or the action it names), so an update can leave
    untouched features alone."""
    text = f"{section}\n{a['name']}\n{a['desc']}" + (f"\n{named['desc']}" if named else "")
    return hashlib.sha1(text.encode()).hexdigest()[:16]


def named_action(a, others):
    """The action a legendary action like "It makes one Claw attack" names: the first one its text mentions."""
    desc, best = a["desc"].lower(), None
    for other in others:
        name = re.sub(r"\s*\(.*?\)\s*$", "", other["name"]).strip().lower()
        m = re.search(rf"\b{re.escape(name)}\b", desc) if name else None
        if m and (best is None or (m.start(), -len(name)) < best[0]):
            best = ((m.start(), -len(name)), other)
    return best[1] if best else None


def _part(dice, kind):
    types = [kind] if kind in S.DAMAGE_TYPES else []
    if len(dice.dice) == 1 and dice.dice[0][0] > 0:
        n, die = dice.dice[0]
        return {"number": n, "denomination": die, "bonus": str(dice.flat) if dice.flat else "", "types": types}
    terms = [f"{n}d{die}" for n, die in dice.dice] + ([str(dice.flat)] if dice.flat or not dice.dice else [])
    return {"custom": {"enabled": True, "formula": " + ".join(terms).replace("+ -", "- ")}, "types": types}


def _targets_save(desc, save):
    """False for the monster's own save ("the worm must succeed on a DC 14 Constitution saving throw or regurgitate")."""
    who = _SAVER.search(desc[:save.start()])
    return not who or who.group(1).split()[-1].lower() in ("target", "creature", "creatures")


def _conditions(desc, save):
    """Conditions a failed save gives: named in the save's own sentence ("... saving throw or fall prone") or in one
    about failing ("On a failure, it ... is poisoned"). Later sentences often describe something else, like what
    happens at 0 hit points. Some wordings name the condition first and end "... avoids the condition"."""
    sentences = [(m.start(), m.group(0)) for m in re.finditer(r".+?(?:[.!?](?=\s+[A-Z])|$)", desc, re.S)]
    near = [text for at, text in sentences if at <= save.start() < at + len(text) or re.search(r"\bon a fail", text, re.I)]
    found = [m for m in map(_COND.search, near) if m]
    if not found and re.search(r"avoids the condition", desc, re.I):
        found = [m for m in [_COND.search(desc)] if m]
    return list(dict.fromkeys(c.lower() for m in found for c in m.groups() if c))


def _template(desc):
    for kind, rx in _AREAS:
        m = rx.search(desc)
        if m:
            return {"type": kind, "size": m.group(1), "width": (m.group(2) or "") if kind == "line" else "", "units": "ft"}
    return None


def build(a, kind, cost, ids, named=None):
    """(activities, uses, effects) for one feature. `kind` is the activation ("action", "legendary", "lair"...),
    `ids` hands out document ids, and `named` is the action a legendary action refers to when it has no numbers itself."""
    desc = a["desc"] if S.HIT.search(a["desc"]) or S.DC_SAVE.search(a["desc"]) or not named else named["desc"]
    hit, save = S.HIT.search(desc), S.DC_SAVE.search(desc)
    if save and not _targets_save(desc, save):
        save = None
    read = S.read_action({"name": a["name"], "desc": desc}) if hit or save else None
    uses, spend = None, []
    recharge, daily = S.RECHARGE.search(a["name"]), S.PER_DAY.search(a["name"])
    if recharge or daily:
        uses = ({"max": "1", "recovery": [{"period": "recharge", "formula": recharge.group(1), "type": "recoverAll"}]}
                if recharge else {"max": daily.group(1), "recovery": [{"period": "day", "type": "recoverAll"}]})
        spend = [{"type": "itemUses", "target": "", "value": "1"}]
    effects = [{"_id": next(ids), "name": c.capitalize(), "statuses": [c], "transfer": False,
                "img": f"systems/dnd5e/icons/svg/statuses/{c}.svg"} for c in (_conditions(desc, save) if save else [])]

    def activity(type_, **more):
        return {"_id": next(ids), "type": type_, "activation": {"type": kind, "value": cost}, "name": "",
                "consumption": {"targets": list(spend)}, **more}

    def saving(damage, template):
        out = activity("save", save={"ability": [S.ABIL_WORD[save.group(2).lower()]], "dc": {"calculation": "", "formula": save.group(1)}},
                       damage={"onSave": "half" if S.HALF.search(desc) else "none", "parts": [_part(d, t) for d, t in damage]},
                       effects=[{"_id": e["_id"]} for e in effects])
        if template:
            out["target"] = {"template": template}
        return out

    if hit:
        how, reach, far = _ATTACK.search(desc), _REACH.search(desc), _RANGE.search(desc)
        ranged = not reach and bool(far or (how and how.group(1).lower() == "ranged"))
        attack = read if read and read["kind"] == "attack" else {"damage": [], "rider": None}
        made = [activity("attack",
                         attack={"ability": "none", "bonus": f"{'-' if hit.group(1) in '-−' else ''}{hit.group(2)}", "flat": True,
                                 "type": {"value": "ranged" if ranged else "melee", "classification": how.group(2).lower() if how else "weapon"}},
                         damage={"includeBase": False, "parts": [_part(d, t) for d, t in attack["damage"]]},
                         range={"value": far.group(1) if ranged and far else reach.group(1) if reach else "5", "units": "ft"})]
        rider = attack["rider"] or {}
        if save and (rider.get("damage") or effects):
            made.append(saving(rider.get("damage") or [], None))
            # Midi-QOL rolls an attack's "other activity" after a hit; dnd5e alone drops the field
            made[0]["otherActivityId"] = made[1]["_id"]
    elif save:
        made = [saving(read["damage"] if read else [], _template(desc))]
    else:
        made = [activity("utility")]
    return {x["_id"]: x for x in made}, uses, effects
