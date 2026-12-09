"""Monster maker: SRD data, challenge rating estimates, scaling, party targets, 5etools and Foundry conversions."""
import json

from studio import monsters as M


def test_srd_is_bundled_with_credit():
    lst = M.srd_list()
    assert len(lst) > 300 and any(x["name"] == "Goblin" for x in lst)
    assert "CC BY 4.0" in M.SRD_CREDIT and "credit" in json.loads(M.SRD_FILE.read_text(encoding="utf-8"))
    g = M.srd_get("goblin")
    assert g["ac"] == 15 and g["skills"] == {"stealth": 6} and g["source"] == "SRD 5.1"


def test_estimate_lands_near_the_official_cr_for_most_srd_monsters():
    off = [abs(M.CRS.index(M.estimate(M.srd_get(x["index"]))["cr"]) - M.CRS.index(x["cr"])) for x in M.srd_list()]
    assert sum(1 for d in off if d <= 2) / len(off) > 0.85
    dragon = M.estimate(M.srd_get("adult-red-dragon"))
    assert dragon["legendary_damage"] > 0 and 15 <= dragon["cr"] <= 19


def test_scaling_moves_every_number_the_table_cares_about():
    g = M.srd_get("goblin")
    big, changes = M.scale(g, 5)
    assert big["cr"] == 5 and 50 <= big["hp"] <= 160 and big["ac"] in (16, 17) and big["skills"]["stealth"] == 7
    assert "to hit" in big["actions"][0]["desc"] and "+4 to hit" not in big["actions"][0]["desc"] and changes[0] == "Challenge 1/4 → 5"
    assert M.estimate(big)["cr"] == 5
    lich, _ = M.scale(M.srd_get("lich"), 10)            # a spellcaster keeps being fragile: its power is in its spells
    assert lich["hp"] < 135
    small, _ = M.scale(M.srd_get("adult-red-dragon"), 8)
    assert small["hp"] < 256 and M.estimate(small)["cr"] <= 10
    assert g["hp"] == 7                                   # the original is untouched


def test_party_targets():
    t = M.party_target([5, 5, 5, 5], "hard", 1)
    assert t["cr"] == 7 and t["budget"] == 3000
    assert M.party_target([5, 5, 5, 5], "hard", 4)["cr"] == 1
    assert M.party_target([3, 3], "medium", 1)["multiplier"] == 1.5      # small parties count monsters as tougher


def test_5etools_homebrew():
    brew = {"monster": [{"name": "Bog Wraith", "size": ["M"], "type": {"type": "undead", "tags": ["swamp"]}, "alignment": ["C", "E"],
                         "ac": [{"ac": 13, "from": ["{@item leather armor|phb}"]}], "hp": {"average": 45, "formula": "10d8"},
                         "speed": {"walk": 30, "fly": {"number": 40}, "canHover": True}, "str": 12, "dex": 16, "con": 10, "int": 8, "wis": 12, "cha": 14,
                         "save": {"dex": "+5"}, "skill": {"stealth": "+5"}, "resist": ["cold", {"resist": ["piercing"], "note": "from nonmagical attacks"}],
                         "senses": ["darkvision 60 ft."], "languages": ["Common"], "cr": "3",
                         "trait": [{"name": "Swamp Step", "entries": ["It ignores {@condition difficult terrain|phb}."]}],
                         "action": [{"name": "Chill Touch", "entries": ["{@atk ms} {@hit 5} to hit, reach 5 ft. {@h}10 ({@damage 3d6}) cold damage, and a {@dc 13} Constitution save."]}]}]}
    m = M.from_5etools(brew)[0]
    assert m["type"] == "undead" and m["subtype"] == "swamp" and m["alignment"] == "chaotic evil" and m["ac_note"] == "leather armor"
    assert m["speed"] == {"walk": 30, "fly": 40} and m["hover"] and m["saves"] == {"dex": 5} and m["cr"] == 3
    assert m["resistances"] == "cold, piercing, from nonmagical attacks"
    assert m["actions"][0]["desc"].startswith("Melee Spell Attack: +5 to hit") and "Hit: 10 (3d6) cold damage, and a DC 13 Constitution save." in m["actions"][0]["desc"]
    assert m["traits"][0]["desc"] == "It ignores difficult terrain."


def test_foundry_actor_round_trip():
    g = M.srd_get("goblin")
    actor = M.to_foundry(g)
    assert actor["type"] == "npc" and actor["system"]["attributes"]["ac"]["flat"] == 15 and actor["system"]["traits"]["size"] == "sm"
    assert actor["system"]["skills"]["ste"]["value"] == 2                  # stealth +6 at CR 1/4 is expertise
    html = actor["items"][1]["system"]["description"]["value"]
    assert "[[/r 1d20+4]]{+4} to hit" in html and "5 ([[/r 1d6+2]]{1d6 + 2})" in html
    assert actor["items"][1]["system"]["activation"]["type"] == "action" and actor["items"][1]["flags"]["lore-studio-bridge"]["fromStudio"]
    back = M.from_foundry({**actor, "_id": "x1", "items": [{**it, "type": "feat"} for it in actor["items"]]})
    assert back["actions"][0]["desc"] == g["actions"][0]["desc"] and back["traits"][0]["name"] == "Nimble Escape"
    assert back["skills"] == {"stealth": 6} and back["ac"] == 15


def test_storage_and_stat_text(tmp_path):
    from studio import campaign
    camp = campaign.create(tmp_path / "Camp", "Test")
    m = M.save(camp, {**M.blank("John Doe's Hound"), "cr": "1/2"})
    assert M.get(camp, m["id"])["cr"] == 0.5 and M.list_monsters(camp)[0]["cr_label"] == "1/2"
    twin = M.save(camp, M.blank("John Doe's Hound"))
    assert twin["id"] != m["id"]
    text = M.stat_text(M.get(camp, m["id"]))
    assert text.startswith(":::stat John Doe's Hound | Medium humanoid") and text.endswith(":::")
    from studio import plans
    assert '<div class="stat"><span class="nm">John Doe&#x27;s Hound</span>' in plans.render("## A\n\n" + text, "T", 1) or \
        'class="stat"' in plans.render("## A\n\n" + text, "T", 1)


def test_scaling_keeps_a_monsters_character():
    """A hard-hitting, fragile monster stays hard-hitting and fragile, and damage really does go up."""
    o = M.srd_get("owlbear")
    up, changes = M.scale(o, 5)
    assert M.offense(up)["dpr"] > M.offense(o)["dpr"] and any(c.startswith("Attack bonuses +") for c in changes)
    assert up["hp"] < M.STATS[5][2]                     # still below the table's hit points for CR 5


def test_an_old_foundry_module_gets_a_clear_message(monkeypatch):
    import time
    import pytest
    from studio import foundry
    monkeypatch.setitem(foundry._status, "last_seen", time.time())
    monkeypatch.setitem(foundry._status, "module", "0.7.5")
    with pytest.raises(foundry.FoundryError, match="needs version 0.8.0 or newer.*yours is 0.7.5"):
        foundry.request("actor_save", {})


def test_encounter_difficulty():
    party = [5, 5, 5, 5]
    ev = M.evaluate(party, [{"cr": 3, "count": 2}])
    assert ev["xp"] == 1400 and ev["multiplier"] == 1.5 and ev["adjusted_xp"] == 2100 and ev["difficulty"] == "medium"
    assert M.evaluate(party, [{"cr": 3, "count": 2}, {"cr": 2, "count": 2}])["difficulty"] == "deadly"     # 2300 × 2
    weak = M.evaluate(party, [{"cr": 3, "count": 2}, {"cr": 0.125, "count": 6}])
    assert weak["counted"] == 2 and weak["multiplier"] == 1.5           # the rats don't make the owlbears scarier
    assert M.evaluate([], [{"cr": 3, "count": 1}])["difficulty"] is None
    assert M.evaluate([3, 3], [{"cr": 1, "count": 1}])["multiplier"] == 1.5   # small party


def test_encounters_saved_with_text(tmp_path):
    from studio import campaign
    camp = campaign.create(tmp_path / "Camp", "Test")
    hound = M.save(camp, {**M.blank("John Doe's Hound"), "cr": 1})
    e = M.encounter_save(camp, {"name": "Ambush at the mill", "notes": "They attack from the loft.",
                                "groups": [{"kind": "monster", "ref": hound["id"], "count": 3}, {"kind": "srd", "ref": "goblin", "count": 4},
                                           {"kind": "srd", "ref": "no-such-thing", "count": 1}]})
    got = M.encounter_get(camp, e["id"])
    assert [(g["name"], g["count"]) for g in got["groups"]] == [("John Doe's Hound", 3), ("Goblin", 4)]
    assert M.encounters(camp)[0]["monsters"] == 7
    text = M.encounter_text(camp, got, [3, 3, 3, 3])
    assert text.startswith("**Ambush at the mill:** 3× John Doe's Hound, 4× Goblin · **") and "{actor:Goblin}" in text
    assert text.count(":::stat ") == 2 and "They attack from the loft." in text


def test_lair_actions_are_kept_sent_to_foundry_and_not_counted_in_cr(tmp_path):
    from studio import campaign
    camp = campaign.create(tmp_path / "Camp", "Test")
    plain = M.clean({"name": "Giant Rat (Sewer Pack)", "actions": [{"name": "Bite", "desc": "Melee Weapon Attack: +4 to hit. Hit: 4 (1d4 + 2) piercing damage."}]})
    lair = M.clean({**plain, "lair": [{"name": "Flood", "desc": "Each creature must make a DC 25 Strength saving throw or take 3 (1d6) cold damage."}]})
    assert lair["lair"][0]["name"] == "Flood" and "**LAIR ACTIONS**" in M.stat_text(lair)
    assert M.offense(lair)["dc"] == M.offense(plain)["dc"]
    actor = M.to_foundry(lair)
    flood = next(i for i in actor["items"] if i["name"] == "Flood")
    # the activity's activation is what the dnd5e sheet groups by
    assert [a["activation"]["type"] for a in flood["system"]["activities"].values()] == ["lair"]
    assert actor["system"]["resources"]["lair"] == {"initiative": 20}
    assert "lair" not in M.to_foundry(plain)["system"]["resources"]  # a lair set by hand in Foundry is left alone
    back = M.from_foundry({**actor, "_id": "x1"})
    assert [a["name"] for a in back["lair"]] == ["Flood"] and "Flood" not in [a["name"] for a in back["traits"]]
    M.save(camp, plain)
    assert M.find_named(camp, "giant rats")["name"] == "Giant Rat (Sewer Pack)"
    assert M.find_named(camp, "Skeletons")["source"] == "SRD 5.1" and M.find_named(camp, "dire unicorns") is None
    assert [M.find_named(camp, x)["name"] for x in ("dire wolves", "mummies", "zombies", "harpies")] == ["Dire Wolf", "Mummy", "Zombie", "Harpy"]
    assert M.plain_name("witches") == M.plain_name("Witch") and M.plain_name("foxes") == M.plain_name("Fox")


def _acts(actor, name):
    it = next(i for i in actor["items"] if i["name"] == name)
    return it, list(it["system"]["activities"].values())


def test_foundry_actions_become_real_activities():
    m = M.clean({"name": "Sand Stinger", "legendary_count": 3, "actions": [
        {"name": "Pincer", "desc": "Melee Weapon Attack: +10 to hit, reach 5 ft., one target. Hit: 9 (1d6 + 6) slashing damage plus 3 (1d6) poison damage."},
        {"name": "Sting", "desc": "Melee Weapon Attack: +10 to hit, reach 10 ft., one target. Hit: 11 (1d10 + 6) piercing damage, and the target must make "
                                  "a DC 17 Constitution saving throw, taking 28 (8d6) poison damage on a failed save, or half as much on a success."},
        {"name": "Needle", "desc": "Ranged Weapon Attack: +5 to hit, range 30/120 ft., one target. Hit: 1 piercing damage plus 21 (6d6) poison damage, and the "
                                   "target is poisoned until it finishes a short or long rest. A successful DC 14 Constitution saving throw halves the "
                                   "poison damage and avoids the condition."},
        {"name": "Acid Spray (Recharge 5-6)", "desc": "It spews acid in a 60-foot line that is 5 feet wide. Each creature in the line makes a DC 17 Dexterity "
                                                      "saving throw. On a failure, it takes 45 (10d8) acid damage and is poisoned for 1 minute. On a success, half damage."},
        {"name": "Roar (3/Day)", "desc": "Each creature within 30 feet must succeed on a DC 15 Wisdom saving throw or become frightened for 1 minute."},
        {"name": "Posture", "desc": "It rears up and hisses."}],
        "legendary": [{"name": "Pincer (Costs 2 Actions)", "desc": "It makes one Pincer attack."}, {"name": "Scuttle", "desc": "It moves up to 20 feet."}],
        "lair": [{"name": "Sinkhole", "desc": "The sand in a 10-foot radius collapses. Each creature there must succeed on a DC 16 Dexterity saving throw "
                                              "or fall prone and be restrained."}]})
    actor = M.to_foundry(m)
    _, (pincer,) = _acts(actor, "Pincer")
    assert pincer["type"] == "attack" and pincer["attack"] == {"ability": "none", "bonus": "10", "flat": True, "type": {"value": "melee", "classification": "weapon"}}
    assert pincer["range"] == {"value": "5", "units": "ft"} and pincer["damage"]["parts"] == [
        {"number": 1, "denomination": 6, "bonus": "6", "types": ["slashing"]}, {"number": 1, "denomination": 6, "bonus": "", "types": ["poison"]}]
    _, (hit, save) = _acts(actor, "Sting")
    assert hit["type"] == "attack" and [p["types"] for p in hit["damage"]["parts"]] == [["piercing"]] and hit["range"]["value"] == "10"
    assert save["type"] == "save" and save["save"] == {"ability": ["con"], "dc": {"calculation": "", "formula": "17"}}
    assert save["damage"] == {"onSave": "half", "parts": [{"number": 8, "denomination": 6, "bonus": "", "types": ["poison"]}]}
    assert hit["otherActivityId"] == save["_id"]  # Midi-QOL rolls the save after a hit
    needle, (hit, save) = _acts(actor, "Needle")
    assert hit["attack"]["type"]["value"] == "ranged" and hit["range"] == {"value": "30", "units": "ft"}
    assert hit["damage"]["parts"] == [{"custom": {"enabled": True, "formula": "1"}, "types": ["piercing"]}]
    assert save["damage"]["onSave"] == "half" and save["damage"]["parts"][0]["number"] == 6 and save["save"]["dc"]["formula"] == "14"
    assert [e["statuses"] for e in needle["effects"]] == [["poisoned"]] and save["effects"] == [{"_id": needle["effects"][0]["_id"]}]
    spray, (save,) = _acts(actor, "Acid Spray (Recharge 5-6)")
    assert spray["system"]["uses"] == {"max": "1", "recovery": [{"period": "recharge", "formula": "5", "type": "recoverAll"}]}
    assert save["consumption"]["targets"] == [{"type": "itemUses", "target": "", "value": "1"}]
    assert save["target"]["template"] == {"type": "line", "size": "60", "width": "5", "units": "ft"} and [e["name"] for e in spray["effects"]] == ["Poisoned"]
    roar, (save,) = _acts(actor, "Roar (3/Day)")
    assert roar["system"]["uses"]["max"] == "3" and save["damage"] == {"onSave": "none", "parts": []} and [e["name"] for e in roar["effects"]] == ["Frightened"]
    _, (plain,) = _acts(actor, "Posture")
    assert plain["type"] == "utility" and plain["activation"] == {"type": "action", "value": 1}
    _, (copy,) = _acts(actor, "Pincer (Costs 2 Actions)")
    assert copy["type"] == "attack" and copy["activation"] == {"type": "legendary", "value": 2} and copy["damage"] == pincer["damage"]
    _, (move,) = _acts(actor, "Scuttle")
    assert move["type"] == "utility" and move["activation"] == {"type": "legendary", "value": 1}
    hole, (save,) = _acts(actor, "Sinkhole")
    assert save["activation"]["type"] == "lair" and save["save"]["dc"]["formula"] == "16" and save["target"]["template"]["type"] == "sphere"  # placed where the GM likes, not stuck to the monster
    assert [e["name"] for e in hole["effects"]] == ["Prone", "Restrained"] and len(save["effects"]) == 2
    ids = [a["_id"] for i in actor["items"] for a in i["system"].get("activities", {}).values()] + [e["_id"] for i in actor["items"] for e in i["effects"]]
    assert len(ids) == len(set(ids)) and all(len(x) == 16 for x in ids)
    back = M.from_foundry({**actor, "_id": "x1"})
    assert [(a["name"], a["desc"]) for a in back["actions"]] == [(a["name"], a["desc"]) for a in m["actions"]]
    assert [a["name"] for a in back["legendary"]] == ["Pincer (Costs 2 Actions)", "Scuttle"] and [a["name"] for a in back["lair"]] == ["Sinkhole"]


def test_every_srd_monster_converts_to_known_activities():
    for x in M.srd_list():
        for it in M.to_foundry(M.srd_get(x["index"]))["items"]:
            assert all(a["type"] in ("attack", "save", "utility") for a in it["system"].get("activities", {}).values())
    _, (breath,) = _acts(M.to_foundry(M.srd_get("adult-red-dragon")), "Fire Breath")
    assert breath["type"] == "save" and breath["target"]["template"] == {"type": "cone", "size": "60", "width": "", "units": "ft"}
    wolf, (bite, trip) = _acts(M.to_foundry(M.srd_get("wolf")), "Bite")
    assert trip["damage"]["parts"] == [] and [e["name"] for e in wolf["effects"]] == ["Prone"]


def _srd_feature(index, name):
    return _acts(M.to_foundry(M.srd_get(index)), name)


def test_foundry_activities_on_awkward_srd_wording():
    # "or 13 (2d8 + 4) piercing damage if used with two hands" is an alternative, not more damage
    _, (spear,) = _srd_feature("gladiator", "Spear")
    assert spear["damage"]["parts"] == [{"number": 2, "denomination": 6, "bonus": "4", "types": ["piercing"]}]
    # paralysis that only happens at 0 hit points is not what a failed save gives
    spider, (_, venom) = _srd_feature("giant-spider", "Bite")
    assert not spider["effects"] and venom["damage"]["parts"][0]["types"] == ["poison"]
    # the monster's own save to keep its meal down is not a save for the target, and damage each turn is not part of the hit
    _, (swallow,) = _srd_feature("behir", "Swallow")
    assert swallow["type"] == "utility"
    _, (bite,) = _srd_feature("kraken", "Bite")
    assert bite["type"] == "attack" and len(bite["damage"]["parts"]) == 1
    # "each creature within 10 ft. of the dragon must succeed" is still the targets' save
    wing, (gust,) = _srd_feature("adult-red-dragon", "Wing Attack (Costs 2 Actions)")
    assert gust["type"] == "save" and gust["activation"]["value"] == 2 and [e["name"] for e in wing["effects"]] == ["Prone"]
    # a legendary action gets the first action it names
    _, (chomp,) = _srd_feature("tarrasque", "Chomp (Costs 2 Actions)")
    assert chomp["type"] == "attack" and chomp["damage"]["parts"][0]["denomination"] == 12
    # saves and attacks with no damage are still saves and attacks
    assert _srd_feature("stone-golem", "Slow")[1][0]["type"] == "save"
    assert _srd_feature("ettercap", "Web")[1][0]["type"] == "attack"
    assert _srd_feature("ankheg", "Acid Spray")[1][0]["target"]["template"]["type"] == "line"
    aura = M.clean({"name": "Ember", "actions": [{"name": "Flare", "desc": "Each creature in a 10-foot radius centered on it must make a DC 12 "
                                                                         "Dexterity saving throw, taking 7 (2d6) fire damage on a failed save."}]})
    assert _acts(M.to_foundry(aura), "Flare")[1][0]["target"]["template"]["type"] == "radius"
    charm, _ = _srd_feature("aboleth", "Enslave")
    assert [e["name"] for e in charm["effects"]] == ["Charmed"]


def test_feature_print_changes_only_with_the_feature():
    def prints(m):
        return {i["name"]: i["flags"]["lore-studio-bridge"]["print"] for i in M.to_foundry(m)["items"]}
    g = M.srd_get("goblin")
    before = prints(g)
    assert before == prints(M.srd_get("goblin"))
    g["actions"][0]["desc"] = g["actions"][0]["desc"].replace("+4 to hit", "+6 to hit")
    after = prints(g)
    changed = g["actions"][0]["name"]
    assert after[changed] != before[changed] and {k: v for k, v in after.items() if k != changed} == {k: v for k, v in before.items() if k != changed}
    # a legendary action that names an attack follows that attack's text
    d = M.srd_get("adult-red-dragon")
    before = prints(d)
    tail = next(a for a in d["actions"] if a["name"] == "Tail")
    tail["desc"] = tail["desc"].replace("to hit", "to hit,")
    assert prints(d)["Tail Attack"] != before["Tail Attack"] and prints(d)["Detect"] == before["Detect"]
