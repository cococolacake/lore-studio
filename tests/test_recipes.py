"""Recipe pages: parsing, matching names for the review screen, and sending them to Fabricate (Foundry faked)."""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from studio import recipes  # noqa: E402

PAGE = """Recipes John Doe the human fighter keeps in his pack.

## Potion of Healing
Makes: 1 Potion of Healing
Needs: 2 Healing Herb, 1 empty vial, 25 gp
Tools: Alchemist's Supplies
Check: Moderate

A red potion.

## Torch Bundle
makes: 3x Torch
needs: Stick, 2 Oil Flask

## Unfinished Idea
Needs: 1 Stick
"""

UNITS = [{"id": "gp-unit", "names": ["gp-unit", "gp", "Gold"]}]


def test_parse():
    rs = recipes.parse(PAGE)
    assert [r["name"] for r in rs] == ["Potion of Healing", "Torch Bundle", "Unfinished Idea"]
    potion, torch, idea = rs
    assert potion["makes"] == [{"qty": 1, "name": "Potion of Healing"}]
    assert potion["needs"] == [{"qty": 2, "name": "Healing Herb"}, {"qty": 1, "name": "empty vial"}, {"qty": 25, "name": "gp"}]
    assert potion["tools"] == ["Alchemist's Supplies"] and potion["check"] == "Moderate"
    assert potion["description"] == "A red potion."
    assert torch["makes"] == [{"qty": 3, "name": "Torch"}]
    assert torch["needs"] == [{"qty": 1, "name": "Stick"}, {"qty": 2, "name": "Oil Flask"}]
    assert idea["makes"] == []


def test_currency_split():
    potion = recipes.parse(PAGE)[0]
    items, coins, missing = recipes.split_coins(potion["needs"], UNITS)
    assert [i["name"] for i in items] == ["Healing Herb", "empty vial"]
    assert coins == [{"unit": "gp-unit", "amount": 25}] and missing == []
    assert recipes.split_coins(potion["needs"], [])[2] == ["gp"]


def test_tier_match():
    tiers = [{"id": "t1", "name": "Easy"}, {"id": "t2", "name": "Moderate"}]
    assert recipes.match_tier("moderate", tiers) == "t2"
    assert recipes.match_tier("Hard", tiers) is None


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.setenv("LORE_STUDIO_HOME", str(tmp_path / "home"))
    from studio import api as api_mod, campaign, foundry
    camp = campaign.create(tmp_path / "Camp", "Demo")
    camp.write_page("crafting", {"title": "Crafting", "type": "recipes"}, PAGE)
    a = api_mod.Api()
    a._campaign = camp
    calls = []

    def fake(kind, args=None, timeout=15):
        calls.append((kind, args))
        if kind == "fabricate_resolve":
            herb = {"uuid": "Item.herb", "name": "Healing Herb", "source": "Already in this crafting system", "component": True}
            known = {u: {"uuid": u, "name": "Remembered", "source": "World"} for u in args["known"]}
            return {"system": {"id": "alch", "name": "Alchemy"}, "units": UNITS,
                    "tiers": [{"id": "t2", "name": "Moderate"}], "known": known,
                    "items": {"Healing Herb": [herb, {"uuid": "Compendium.x.Item.h", "name": "Healing Herb", "source": "Pack"}],
                              "Potion of Healing": [{"uuid": "Item.potion", "name": "Potion of Healing", "source": "World"}],
                              "Torch": [{"uuid": "Item.t1", "name": "Torch", "source": "World"}, {"uuid": "Item.t2", "name": "Torch", "source": "Pack"}]},
                    "tools": {}}
        if kind == "fabricate_apply":
            return {"items": {n: u or f"Item.new-{n}" for n, u in args["items"].items()},
                    "tools": {n: u or f"Item.new-{n}" for n, u in args["tools"].items()},
                    "recipes": [{"key": r["key"], "id": r["id"] or f"rec-{i}", "action": "updated" if r["id"] else "created"}
                                for i, r in enumerate(args["recipes"])]}
        raise AssertionError(kind)

    monkeypatch.setattr(foundry, "request", fake)
    return a, camp, calls


def test_prepare(app):
    a, camp, calls = app
    data = a.fabricate_prepare("crafting", "alch")
    assert camp.read_page("crafting")["meta"]["fabricate-system"] == "alch"
    rows = {r["name"]: r for r in data["rows"]}
    assert "gp" not in rows                                     # a currency unit, not an item
    assert rows["Healing Herb"]["pick"] == "Item.herb"          # the component already in the system wins
    assert rows["Potion of Healing"]["pick"] == "Item.potion"   # the only match
    assert rows["Torch"]["pick"] is None                        # two matches: the GM picks
    assert rows["Stick"]["candidates"] == [] and rows["Stick"]["pick"] is None
    assert rows["Alchemist's Supplies"]["kind"] == "tool"
    assert data["checks"] == [{"name": "Moderate", "tier": "t2"}]
    assert data["problems"] == ["Unfinished Idea has no Makes line, so it can't be sent."]


def test_send_then_resend_updates(app):
    a, camp, calls = app
    data = a.fabricate_prepare("crafting", "alch")
    picks = {r["key"]: r["pick"] or "create" for r in data["rows"]}
    picks["item:torch"] = "Item.t2"
    res = a.fabricate_send("crafting", "alch", picks, {"Moderate": "t2"}, data["units"])
    assert res["created"] == 2 and res["updated"] == 0
    assert res["failed"] == [{"name": "Unfinished Idea", "error": "It has no Makes line."}]

    sent = calls[-1][1]
    potion = sent["recipes"][0]
    assert potion["coins"] == [{"unit": "gp-unit", "amount": 25}] and potion["tier"] == "t2"
    assert [n["name"] for n in potion["needs"]] == ["Healing Herb", "empty vial"]
    assert sent["items"]["Stick"] is None and sent["items"]["Torch"] == "Item.t2"

    # the second time, every pick is remembered and the recipes are updated, not duplicated
    again = a.fabricate_prepare("crafting", "alch")
    rows = {r["name"]: r for r in again["rows"]}
    assert rows["Torch"]["pick"] == "Item.t2" and rows["Stick"]["pick"] == "Item.new-Stick"
    picks = {r["key"]: r["pick"] for r in again["rows"]}
    res = a.fabricate_send("crafting", "alch", picks, {"Moderate": "t2"}, again["units"])
    assert res["updated"] == 2 and res["created"] == 0
    assert calls[-1][1]["recipes"][0]["id"] == "rec-0"


def test_send_needs_every_pick(app):
    a, _, _ = app
    data = a.fabricate_prepare("crafting", "alch")
    from studio import campaign
    with pytest.raises(campaign.CampaignError, match="Torch"):
        a.fabricate_send("crafting", "alch", {r["key"]: r["pick"] or "create" for r in data["rows"] if r["name"] != "Torch"}, {}, data["units"])


def test_coins_as_a_result(app):
    a, camp, calls = app
    camp.write_page("selling", {"title": "Selling", "type": "recipes"}, "## Sell Herbs\nMakes: 10 gp\nNeeds: 3 Healing Herb\n")
    data = a.fabricate_prepare("selling", "alch")
    assert [r["name"] for r in data["rows"]] == ["Healing Herb"]
    res = a.fabricate_send("selling", "alch", {r["key"]: r["pick"] for r in data["rows"]}, {}, data["units"])
    assert res["created"] == 1
    sent = calls[-1][1]["recipes"][0]
    assert sent["makes"] == [] and sent["makeCoins"] == [{"unit": "gp-unit", "amount": 10}]


def test_coin_only_recipe_without_a_unit_is_explained(app):
    a, camp, calls = app
    camp.write_page("potions", {"title": "Potions", "type": "recipes"}, "## Potion of Healing\nMakes: 1 Potion of Healing\nNeeds: 50 gp\n")
    data = a.fabricate_prepare("potions", "alch")
    res = a.fabricate_send("potions", "alch", {r["key"]: r["pick"] for r in data["rows"]}, {}, [])
    assert res["failed"] == [{"name": "Potion of Healing", "error": "Its only cost is gp, and Fabricate has no currency unit for that yet."}]
    assert calls[-1][0] == "fabricate_resolve"      # nothing was sent to Foundry


def test_dump_round_trips_and_tidies():
    page = recipes.parse_page(PAGE)
    assert page["intro"] == "Recipes John Doe the human fighter keeps in his pack."
    md = recipes.dump(page)
    assert recipes.parse_page(md) == page
    assert "Makes: 3 Torch\nNeeds: 1 Stick, 2 Oil Flask" in md          # "makes: 3x Torch" and a missing quantity, tidied
    assert "## Unfinished Idea\nNeeds: 1 Stick\n" in md                   # empty lines are left out
    assert md.startswith("Recipes John Doe") and md.endswith("\n")


def test_dump_from_the_form():
    md = recipes.dump({"intro": "", "recipes": [
        {"name": "Potion of Healing", "makes": [{"qty": "1", "name": "Potion of Healing"}], "needs": [{"qty": 50, "name": "gp"}, {"qty": 2, "name": " "}],
         "tools": ["", "Alchemist's Supplies"], "check": "Easy", "description": "A red potion."},
        {"name": "  ", "makes": [], "needs": [], "tools": [], "check": "", "description": ""}]})
    assert md == "## Potion of Healing\nMakes: 1 Potion of Healing\nNeeds: 50 gp\nTools: Alchemist's Supplies\nCheck: Easy\n\nA red potion.\n"


def test_names_in(app):
    a, camp, _ = app
    camp.write_page("not-recipes", {"title": "Notes"}, "## Dragon\nMakes: 1 Egg\n")
    names = a.recipe_names()
    assert "Healing Herb" in names and "Alchemist's Supplies" in names and "Egg" not in names


def test_dump_keeps_tricky_text_and_names():
    page = {"intro": "Intro\n## Not a recipe", "recipes": [
        {"name": "Brine", "makes": [{"qty": 1, "name": "Salt, Coarse"}], "needs": [{"qty": 2, "name": "X Marks"}],
         "tools": ["Kit, Basic"], "check": "", "description": "Notes\n## Variant\nNeeds: more love"}]}
    back = recipes.parse_page(recipes.dump(page))
    assert len(back["recipes"]) == 1
    r = back["recipes"][0]
    assert r["makes"] == [{"qty": 1, "name": "Salt, Coarse"}] and r["needs"] == [{"qty": 2, "name": "X Marks"}]
    assert r["tools"] == ["Kit, Basic"]
    assert "Variant" in r["description"] and "more love" in r["description"]
    assert back["intro"] == "Intro\n### Not a recipe"


def test_real_items_beat_blank_ones(app, monkeypatch):
    a, camp, _ = app
    from studio import foundry
    camp.write_page("wands", {"title": "Wands", "type": "recipes"}, "## Wand\nMakes: 1 Wand\nNeeds: 1 Horn, 1 Bark, 1 Stick\n")
    blank_wand = {"uuid": "Item.blank", "name": "Wand", "source": "World, blank", "blank": True}
    real_wand = {"uuid": "Compendium.hamund.Item.w", "name": "Wand", "source": "Hamund"}
    blank_horn = {"uuid": "Item.horn", "name": "Horn", "source": "Already in this crafting system", "component": True, "blank": True}
    real_horn = {"uuid": "Compendium.hamund.Item.h", "name": "Horn", "source": "Hamund"}
    stick = {"uuid": "Item.stick", "name": "Stick", "source": "World, blank", "blank": True}
    # a remembered blank pick for Wand, as left by an earlier send
    state = recipes.load_state(camp)
    state["picks"]["alch"] = {"item:wand": "Item.blank"}
    recipes.save_state(camp, state)

    def fake(kind, args=None, timeout=15):
        return {"system": {"id": "alch", "name": "Alchemy"}, "units": [], "tiers": [], "known": {"Item.blank": blank_wand},
                "items": {"Wand": [blank_wand, real_wand], "Horn": [blank_horn, real_horn],
                          "Bark": [{"uuid": "Item.b1", "name": "Bark", "source": "World"}, {"uuid": "Item.b2", "name": "Bark", "source": "Pack"}],
                          "Stick": [stick]}, "tools": {}}

    monkeypatch.setattr(foundry, "request", fake)
    rows = {r["name"]: r["pick"] for r in a.fabricate_prepare("wands", "alch")["rows"]}
    assert rows["Wand"] == "Compendium.hamund.Item.w"     # the remembered blank pick gives way
    assert rows["Horn"] == "Compendium.hamund.Item.h"     # so does a blank component
    assert rows["Bark"] is None                           # two real items: still the GM's choice
    assert rows["Stick"] == "Item.stick"                  # a blank item is fine when it's all there is
