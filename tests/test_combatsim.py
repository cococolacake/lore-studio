"""The combat simulator: reading stat blocks and sheets, and running fights."""
import random

from studio import combatsim as S, monsters as M


def srd(name):
    return M.srd_get(next(m["index"] for m in M.srd() if m["name"] == name))


def pc(name, level=5, **sheet):
    base = {"name": name, "level": level, "hp": 40, "hp_max": 40, "ac": 16, "abilities": {"dex": {"mod": 2}}}
    return {"character": name, "level": str(level), "sheet": {**base, **sheet}}


def test_dice_average_and_crit_rules():
    d = S.Dice("2d6 + 4")
    assert d.average() == 11
    rng = random.Random(1)
    assert all(6 <= d.roll(rng) <= 16 for _ in range(200))
    # max + roll: the crit adds the dice at their highest (12) on top of a normal roll
    assert all(d.roll(rng, crit=True, crit_rule="max") >= 18 for _ in range(200))
    assert S.Dice("1d8 + 1d6 - 1").average() == 7
    assert not S.Dice("")


def test_multiattack_reads_counts_and_ignores_replacements():
    dragon = S.build_monster(srd("Young Red Dragon"), "Dragon")
    assert sorted((n, a["name"]) for n, a in dragon["plan"]) == [(1, "Bite"), (2, "Claw")]
    breath = next(a for a in dragon["actions"] if a["name"] == "Fire Breath")
    assert breath["kind"] == "save" and breath["recharge"] == 5 and breath["area"] and breath["half"]
    m = M.clean({"name": "Many Hands", "hp": 100, "ac": 15, "actions": [
        {"name": "Multiattack", "desc": "She makes three Golden Dagger attacks. She can replace one of them with Unseen Gaze."},
        {"name": "Golden Dagger", "desc": "Melee Weapon Attack: +9 to hit, reach 10 ft., one target. Hit: 10 (2d4 + 5) slashing damage."},
        {"name": "Unseen Gaze", "desc": "One creature must succeed on a DC 18 Wisdom saving throw or take 16 (3d10) psychic damage."},
        {"name": "The Offer (1/Day)", "desc": "She offers one creature the thing it wants most."}],
        "legendary": [{"name": "Golden Dagger", "desc": "She makes one Golden Dagger attack."},
                      {"name": "Gaze (Costs 2 Actions)", "desc": "She uses Unseen Gaze."}]})
    b = S.build_monster(m, "Nirvaan")
    assert [(n, a["name"]) for n, a in b["plan"]] == [(3, "Golden Dagger")]
    assert [(x["name"], x["cost"]) for x in b["legendary"]] == [("Golden Dagger", 1), ("Unseen Gaze", 2)]
    assert "The Offer (1/Day)" in b["skipped"]


def test_multiattack_keeps_each_count_with_its_own_attack():
    m = M.clean({"name": "Stinger", "actions": [
        {"name": "Multiattack", "desc": "In its true form, one Sting and two Pincer attacks. As a beast, two Pincer attacks."},
        {"name": "Pincer", "desc": "Melee Weapon Attack: +5 to hit, reach 5 ft., one target. Hit: 5 (1d6 + 2) slashing damage."},
        {"name": "Sting", "desc": "Melee Weapon Attack: +5 to hit, reach 5 ft., one target. Hit: 5 (1d6 + 2) piercing damage."}]})
    assert sorted((n, a["name"]) for n, a in S.build_monster(m, "Stinger")["plan"]) == [(1, "Sting"), (2, "Pincer")]


def test_character_from_sheet_and_estimate_without_one():
    c = S.build_character(pc("Namid", 9, attacks_per_action=2, saves={"dex": 6},
                             attacks=[{"name": "Longsword", "kind": "attack", "to_hit": 8, "weapon": True,
                                       "damage": [{"formula": "1d8 + 4", "type": "slashing"}]}],
                             heals=[{"name": "Healing Word", "formula": "2d4 + 4", "activation": "bonus", "level": 1}],
                             slots={"1": 3}))
    assert c["attacks_per_action"] == 2 and c["saves"]["dex"] == 6 and c["slots"] == {1: 3}
    assert c["options"][0]["name"] == "Longsword" and c["heals"][0]["name"] == "Healing Word" and not c["notes"]
    guess = S.build_character({"character": "Argath", "level": "9"})
    assert guess["hp_max"] == 72 and "estimated" in guess["options"][0]["name"] and guess["notes"]


def test_easy_and_impossible_fights_come_out_that_way():
    party = [pc(f"PC{i}", 5) for i in range(4)]
    easy = S.simulate(party, [(srd("Goblin"), 4)], runs=300, seed=7)
    hard = S.simulate(party, [(srd("Adult Red Dragon"), 1)], runs=300, seed=7)
    assert easy["win"] >= 95 and easy["rounds"]
    assert hard["win"] <= 5 and hard["loss"] >= 90
    assert len(easy["party"]) == 4 and easy["sample"][-1].startswith("The party")


def test_immunity_and_phases():
    party = [pc("Cleric", 9, attacks=[{"name": "Sacred Flame", "kind": "save", "dc": 16, "ability": "dex", "half": False,
                                        "damage": [{"formula": "2d8", "type": "radiant"}]}])]
    angel = M.clean({"name": "Angel", "hp": 30, "ac": 12, "immunities": "radiant",
                     "actions": [{"name": "Slam", "desc": "Melee Weapon Attack: +5 to hit, reach 5 ft. Hit: 1 (1d1) bludgeoning damage."}]})
    r = S.simulate(party, [(angel, 1)], runs=50, seed=1, opts={"max_rounds": 5})
    assert r["party"][0]["dealt"] == 0 and r["stalemate"] == 100
    two = S.simulate([pc(f"PC{i}", 5) for i in range(4)], [(srd("Goblin"), 2), (srd("Goblin"), 2)], runs=50, seed=2, opts={"phases": True})
    assert two["phases"] == 2 and two["win"] >= 90


def test_needs_party_and_monsters():
    import pytest
    with pytest.raises(ValueError):
        S.simulate([], [(srd("Goblin"), 1)])
    with pytest.raises(ValueError):
        S.simulate([pc("A")], [])


def test_result_lists_every_option_a_character_can_use():
    attacks = [{"name": f"Spell {i}", "kind": "attack", "to_hit": 8, "damage": [{"formula": "1d10", "type": "fire"}]} for i in range(12)]
    heals = [{"name": f"Heal {i}", "formula": "1d8", "level": 0} for i in range(6)]
    r = S.simulate([pc("Namid", 9, attacks=attacks, heals=heals)], [(srd("Goblin"), 1)], runs=5, seed=3)
    assert len(r["party"][0]["options"]) == 12 and len(r["party"][0]["heals"]) == 6


def monster(**m):
    return M.clean({"name": "Thing", "hp": 60, "ac": 10, "actions": [
        {"name": "Slam", "desc": "Melee Weapon Attack: +0 to hit, reach 5 ft. Hit: 1 (1d1) bludgeoning damage."}], **m})


def fight(party, foes, seed=1, **opts):
    """One fight with its log, for tests that need to see what happened."""
    log = []
    f = S.Fight([S.build_character(p) for p in party], [[S.build_monster(m, m["name"]) for m in foes]], opts, random.Random(seed), log)
    return f, f.run(), log


def test_attack_with_a_save_rolls_the_save():
    bite = {"name": "Bite", "desc": "Melee Weapon Attack: +30 to hit, reach 5 ft., one target. Hit: 2 (1d1 + 1) piercing damage, and the target "
            "must make a DC 15 Constitution saving throw, taking 8 (8d1) poison damage on a failed save, or half as much on a success."}
    a = S.build_monster(monster(actions=[bite]), "Snake")["actions"][0]
    assert a["kind"] == "attack" and a["damage"][0][0].average() == 2
    assert a["rider"]["dc"] == 15 and a["rider"]["ability"] == "con" and a["rider"]["half"] and a["rider"]["damage"][0][0].average() == 8
    # +20 Constitution always saves: 2 for the hit and half of 8, never the full 10
    _, _, log = fight([pc("Tank", saves={"con": 20})], [monster(actions=[bite])], max_rounds=6, nat1_misses=False)
    hits = [x for x in log if "Bite" in x]
    assert hits and all(x.endswith(": 6 (saved)") or "(crit)" in x for x in hits)


def test_rider_when_the_save_sentence_comes_last():
    sting = {"name": "Sting", "desc": "Melee Weapon Attack: +5 to hit, reach 5 ft., one target. Hit: 7 (1d8 + 3) piercing damage plus 10 (3d6) poison "
             "damage, and the target is poisoned until it finishes a short or long rest. A successful DC 14 Constitution saving throw halves "
             "the poison damage and avoids the condition."}
    a = S.build_monster(monster(actions=[sting]), "Wasp")["actions"][0]
    assert [t for _, t in a["damage"]] == ["piercing"] and [t for _, t in a["rider"]["damage"]] == ["poison"]
    assert a["rider"]["dc"] == 14 and a["rider"]["half"] and a["rider"]["condition"] == "poisoned" and not a["rider"]["repeat"]
    # "stable but poisoned" only applies to a target the poison dropped to 0
    spider = next(x for x in S.build_monster(srd("Giant Spider"), "Spider")["actions"] if x["name"] == "Bite")
    assert spider["rider"]["damage"] and not spider["rider"]["condition"]


def test_regeneration_and_what_shuts_it_off():
    troll = S.build_monster(srd("Troll"), "Troll")
    assert troll["regen"]["dice"].average() == 10 and troll["regen"]["off"] == {"acid", "fire"}

    def burn(kind):  # half on a save, so the troll takes this damage type every single round
        return pc("Mage", attacks=[{"name": "Burn", "kind": "save", "dc": 15, "ability": "dex", "half": True,
                                    "damage": [{"formula": "4", "type": kind}]}])
    _, _, fire = fight([burn("fire")], [srd("Troll")], max_rounds=6)
    _, _, slash = fight([burn("slashing")], [srd("Troll")], max_rounds=6)
    assert not any("regains" in x for x in fire) and any("regains" in x for x in slash)


def test_magic_resistance_gives_advantage_against_spells_only():
    res = [{"name": "Magic Resistance", "desc": "The thing has advantage on saving throws against spells and other magical effects."}]

    def saved(traits, **attack):
        cast = pc("Mage", attacks=[{"name": "Bolt", "kind": "save", "dc": 15, "ability": "dex", "half": False,
                                    "damage": [{"formula": "1", "type": "fire"}], **attack}])
        _, _, log = fight([cast], [monster(hp=5000, traits=traits)], seed=4, max_rounds=400)
        return sum("(saved)" in x for x in log) / sum("Bolt" in x for x in log)
    plain = saved([], spell=True)
    assert saved(res, spell=True) > plain + 0.15
    assert abs(saved(res, spell=False, weapon=True) - plain) < 0.1
    # an older Foundry module sends no spell flag: a cantrip with a save still counts as a spell
    assert saved(res, level=0) > plain + 0.15


def test_lair_reinforcements_join_the_fight():
    boss = monster(name="Warren Queen", hp=400, lair=[{"name": "More of Them", "desc": "1d4 goblins arrive from the tunnels."}])
    log = S.simulate([pc("A")], [(boss, 1), (srd("Goblin"), 1)], runs=1, seed=1, opts={"max_rounds": 6})["sample"]
    assert any("More of Them:" in x and "Goblin join" in x for x in log)
    # found in the encounter under a bracketed name, left out when it's nowhere, found through the lookup otherwise
    guard = {**srd("Goblin"), "name": "Goblin (Tunnel Guard)"}
    assert not S.simulate([pc("A")], [(boss, 1), (guard, 1)], runs=5, seed=2)["left_out"][0]["lair"]
    assert S.simulate([pc("A")], [(boss, 1)], runs=5, seed=2)["left_out"][0]["lair"] == ["More of Them"]
    wordy = monster(name="Warren Queen", hp=400, lair=[{"name": "Dig", "desc": "Two goblins claw their way out of the ground and join the fight."}])
    r = S.simulate([pc("A")], [(wordy, 1)], runs=1, seed=2, find=lambda name: srd("Goblin") if name == "goblins" else None, opts={"max_rounds": 6})
    assert any("Dig: 2 Goblin join" in x for x in r["sample"])


def test_lair_reinforcements_stop_at_twelve_foes():
    boss = monster(name="Warren Queen", hp=4000, lair=[{"name": "A", "desc": "8 goblins arrive."}, {"name": "B", "desc": "8 goblins appear."}])
    built = [S.build_monster(boss, "Queen"), S.build_monster(srd("Goblin"), "Goblin")]
    for a in built[0]["lair"]:
        a["monster"] = built[1]
    f = S.Fight([S.build_character(pc("A", hp_max=9000, hp=9000, attacks=[
        {"name": "Poke", "kind": "attack", "to_hit": -20, "damage": [{"formula": "1", "type": "piercing"}]}]))], [built], {"max_rounds": 8}, random.Random(3))
    foes = [f.spawn(m) for m in built]
    for _ in range(4):
        f.lair_turn(foes[0], foes)
    assert len(foes) == S.MAX_FOES


def test_lair_action_never_repeats_and_unreadable_ones_are_listed():
    lair = [{"name": "Rockfall", "desc": "Each creature must make a DC 12 Dexterity saving throw, taking 3 (1d6) bludgeoning damage on a failed save."},
            {"name": "Geyser", "desc": "Each creature must make a DC 12 Dexterity saving throw, taking 3 (1d6) fire damage on a failed save."}]
    _, _, log = fight([pc("A", hp_max=900, hp=900)], [monster(hp=900, lair=lair)], max_rounds=12)
    used = [("Rockfall" in x) for x in log if "Rockfall" in x or "Geyser" in x]
    assert len(used) == 12 and all(a != b for a, b in zip(used, used[1:]))
    _, _, log = fight([pc("A", hp_max=900, hp=900)], [monster(hp=900, lair=lair), monster(hp=900, lair=lair)], max_rounds=12)
    assert sum("Rockfall" in x or "Geyser" in x for x in log) == 12  # two of the same boss share the lair turn
    odd = monster(lair=[{"name": "", "desc": "The walls weep until the next round."}, {"name": "Call", "desc": "Two dire unicorns arrive."}])
    r = S.simulate([pc("A")], [(odd, 1)], runs=5, seed=1)
    assert r["left_out"][0]["lair"] == ["The walls weep until the next", "Call"] and "  Call: not simulated" in r["sample"]


def test_poisoned_characters_attack_with_disadvantage():
    def spit(tail):
        return monster(hp=5000, actions=[{"name": "Spit", "desc": "One creature must make a DC 30 Constitution saving throw. On a failure, it takes "
                                          f"1 (1d1) acid damage and is poisoned{tail}"}])
    sword = [{"name": "Sword", "kind": "attack", "to_hit": 0, "weapon": True, "damage": [{"formula": "1", "type": "slashing"}]}]

    def hit_rate(foe, **sheet):
        _, _, log = fight([pc("A", hp_max=9000, hp=9000, attacks=sword, **sheet)], [foe], seed=5, max_rounds=400)
        swings = [x for x in log if "Sword" in x]
        return sum("miss" not in x for x in swings) / len(swings), log
    healthy, _ = hit_rate(monster(hp=5000))
    sick, _ = hit_rate(spit("."))
    assert sick < healthy - 0.15
    immune, _ = hit_rate(spit("."), condition_immunities=["poisoned"])
    assert abs(immune - healthy) < 0.1
    lasting = S.build_monster(spit("."), "Thing")["actions"][0]
    passing = S.build_monster(spit(" for 1 minute (it repeats the save at the end of each of its turns)."), "Thing")["actions"][0]
    assert lasting["condition"] == passing["condition"] == "poisoned" and passing["repeat"] and not lasting["repeat"]
    # a disease's "every 24 hours ... must repeat the saving throw" is not a save at the end of each turn
    assert not next(x for x in S.build_monster(srd("Otyugh"), "Otyugh")["actions"] if x["name"] == "Bite")["rider"]["repeat"]
    # with +40 to the save, one that can be repeated is gone at the end of their next turn, and a lasting one stays
    f, _, _ = fight([pc("A", saves={"con": 40})], [monster()], max_rounds=1)
    f.log.clear()
    f.poison(f.pcs[0], passing)
    f.poison(f.pcs[0], passing)
    assert f.log == ["  A is poisoned"]  # poisoned again while still poisoned: said once
    for effect, still in ((passing, False), (lasting, True)):
        f.pcs[0]["poisoned"] = effect
        f.shake_off(f.pcs[0])
        assert bool(f.pcs[0]["poisoned"]) == still


def test_read_traits_leave_the_left_out_list():
    m = srd("Troll")
    m["traits"] += [{"name": "Magic Resistance", "desc": "The troll has advantage on saving throws against spells and other magical effects."}]
    b = S.build_monster(m, "Troll")
    assert b["magic_res"] and "Regeneration" not in b["ignored_traits"] and "Magic Resistance" not in b["ignored_traits"]
    assert "Keen Smell" in b["ignored_traits"]


def test_flat_damage_without_dice_is_read():
    a = S.read_action({"name": "Claw", "desc": "Melee Weapon Attack: +5 to hit, reach 5 ft., one target. Hit: 1 bludgeoning damage."})
    assert a["kind"] == "attack" and [(d.average(), t) for d, t in a["damage"]] == [(1, "bludgeoning")]


def test_alternative_and_ongoing_damage_is_not_added_to_the_hit():
    spear = next(a for a in S.build_monster(srd("Gladiator"), "G")["actions"] if a["name"] == "Spear")
    assert [d.average() for d, _ in spear["damage"]] == [11]
    bite = S.read_action({"name": "Bite", "desc": "Melee Weapon Attack: +7 to hit, reach 5 ft., one target. Hit: 10 (2d6 + 3) piercing damage, and the "
                                                  "target takes 7 (2d6) acid damage at the start of each of its turns."})
    assert [d.average() for d, _ in bite["damage"]] == [10]
