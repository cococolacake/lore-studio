"""The GM vault: entries, shops and their stock, and the cards plans show for them."""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from studio import api as api_mod, campaign, playersite, vault  # noqa: E402


@pytest.fixture
def a(tmp_path, monkeypatch):
    monkeypatch.setenv("LORE_STUDIO_HOME", str(tmp_path / "home"))
    api = api_mod.Api()
    api._campaign = campaign.create(tmp_path / "Camp", "Test")
    return api


def test_entries_live_in_a_gm_only_folder(a):
    camp = a._campaign
    camp.create_page(None, "John Doe")
    npc = a.vault_save({"kind": "npc", "title": "John Doe", "about": "John Doe",
                        "fields": {"look": "Red cloak,\n missing two fingers", "voice": "Booming", "secret": "Owes the guild"}, "notes": "Met the party at the docks."})
    assert npc["id"] == "GM Vault/NPCs/John Doe" and npc["fields"]["look"] == "Red cloak, missing two fingers" and npc["about_title"] == "John Doe"
    assert camp.read_page(npc["id"])["meta"]["visibility"] == "gm"
    assert not any(p["id"].startswith("GM Vault") for p in playersite._visible_pages(camp, []))      # players never get any of it
    assert camp.read_page("John Doe")["meta"].get("secret") is None                                  # the player page is untouched
    assert [e["id"] for e in a.vault_for("John Doe")] == [npc["id"]] and a.vault_for("index") == []
    edited = a.vault_save({**npc, "fields": {**npc["fields"], "persona": "Boastful"}})
    assert edited["id"] == npc["id"] and edited["fields"]["persona"] == "Boastful" and edited["notes"] == "Met the party at the docks."
    assert [e["kind"] for e in a.vault_list()] == ["npc"]


def test_a_shop_remembers_what_it_sold_unless_it_restocks(a):
    shop = a.vault_save({"kind": "shop", "title": "The Rusty Anchor", "fields": {"owner": "Jane Roe"}, "notes": "Smells of tar.",
                         "stock": [{"name": "Rope", "price": "1 gp", "qty": 2}, {"name": "Lantern oil", "price": "a favour", "qty": None}, {"name": "", "price": "x"}]})
    assert shop["stock"] == [{"name": "Rope", "price": "1 gp", "qty": 2}, {"name": "Lantern oil", "price": "a favour", "qty": None}]
    assert shop["notes"] == "Smells of tar." and shop["owner_title"] == "Jane Roe" and shop["restocks"] is False
    sid = a._campaign.create_session("Market Day", 7)
    a.vault_sell(shop["id"], "Rope", sid)
    after = a.vault_sell(shop["id"], "Rope", sid)
    assert after["stock"][0]["qty"] == 0 and after["sold"] == ["Session 7: sold Rope", "Session 7: sold Rope"]
    with pytest.raises(campaign.CampaignError):
        a.vault_sell(shop["id"], "Rope", sid)
    assert a.vault_sell(shop["id"], "Lantern oil")["stock"][1]["qty"] is None                         # plenty stays plenty
    restocking = a.vault_save({**after, "restocks": True, "stock": [{"name": "Rope", "price": "1 gp", "qty": 2}]})
    assert restocking["sold"] == after["sold"] + ["Sold Lantern oil"]                                # editing keeps the sales
    assert a.vault_sell(shop["id"], "Rope", sid)["stock"][0]["qty"] == 2


def test_plans_show_vault_cards_and_changes_carry_to_later_sessions(a):
    camp = a._campaign
    npc = a.vault_save({"kind": "npc", "title": "John Doe", "fields": {"look": "Red cloak", "voice": "Booming", "secret": "Owes the guild"}})
    shop = a.vault_save({"kind": "shop", "title": "The Rusty Anchor", "stock": [{"name": "Rope", "price": "1 gp", "qty": 0}]})
    s1, s2, s3 = (camp.create_session(f"Night {n}", n) for n in (1, 2, 3))
    assert a.vault_ref(s1, npc["id"]) == f":::vault {npc['id']}\n:::\n"
    a.save_plan(s1, f"## Docks\n:::vault {npc['id']}\n:::\n\n:::vault {shop['id']}\n:::\n\n:::vault GM Vault/NPCs/Gone\n:::\n")
    html = (camp.session_dir(s1) / "plan.html").read_text(encoding="utf-8")
    assert f'<div class="vcard" data-vault="{npc["id"]}"><span class="nm">John Doe</span><span class=ln>NPC</span>' in html
    assert "<dt>Voice</dt><dd>Booming</dd>" in html and "<dd class=secret>Owes the guild</dd>" in html
    assert '<li data-item="Rope" class=out>' in html and "sold out" in html and "Not in the vault any more" in html
    a.save_plan(s2, f"## Inn\n:::vault {npc['id']}\nvoice: Hoarse, hiding his accent\n:::\n")
    assert "<dd>Hoarse, hiding his accent</dd>" in a.live_scene(s2, "s1") and "<dd>Red cloak</dd>" in a.live_scene(s2, "s1")
    assert "<dd>Booming</dd>" in a.live_scene(s1, "s1")                                              # earlier sessions keep their own
    assert a.vault_ref(s3, npc["id"]) == f":::vault {npc['id']}\nvoice: Hoarse, hiding his accent\n:::\n"
    assert a.vault_entry(npc["id"])["fields"]["voice"] == "Booming"                                  # the vault itself never changes
    assert [u["label"] for u in a.vault_uses(npc["id"])] == ["Session 1", "Session 2"]
    assert vault.entry(camp, "GM Vault/NPCs/Gone") is None


def test_ai_drafts_an_entry_from_the_lore(a, monkeypatch):
    from studio import claude
    camp = a._campaign
    camp.create_page(None, "Jane Roe")
    camp.write_page("Jane Roe", {"title": "Jane Roe", "tags": ["npc"]}, "A fishmonger with a scar across her chin.")

    def fake_message(model, system, messages, max_tokens=0, tools=None, tool_choice=None, opener=None, **k):
        assert "scar across her chin" in messages[0]["content"] and "look, voice, persona, wants, secret" in messages[0]["content"]
        return {"content": [{"type": "tool_use", "name": "fill_entry", "input": {
            "fields": {"look": "Scarred chin,\n fish scales on her apron", "mood": "ignored"}, "stock": [{"name": "Eels", "price": "2 cp"}]}}]}
    monkeypatch.setattr(claude, "message", fake_message)
    assert a.vault_draft("npc", "Jane Roe", "Jane Roe") == {"fields": {"look": "Scarred chin, fish scales on her apron"}, "stock": []}


def test_live_mode_cards_are_kept_in_the_vault_not_on_the_player_page(a):
    camp = a._campaign
    camp.create_page(None, "Jane Roe")
    camp.write_page("Jane Roe", {"title": "Jane Roe", "tags": ["npc"]}, "A fishmonger.")
    before = camp.read_page("Jane Roe")
    card = a.save_npc_card("Jane Roe", {"look": "Scarred chin", "secret": "Works for the guild"})
    assert card["id"] == "Jane Roe" and card["look"] == "Scarred chin" and card["secret"] == "Works for the guild"
    after = camp.read_page("Jane Roe")
    assert after["meta"] == before["meta"] and after["body"] == before["body"]
    entry = a.vault_for("Jane Roe")[0]
    assert entry["kind"] == "npc" and entry["fields"]["secret"] == "Works for the guild"
    a.save_npc_card("Jane Roe", {"persona": "Sly"})                                # a second save edits the same entry
    assert len(a.vault_list()) == 1 and a.npc_cards(["Jane Roe"])[0]["look"] == "Scarred chin"
    assert a.save_npc_card(entry["id"], {"voice": "Low"})["voice"] == "Low" and a.npc_cards(["Jane Roe"])[0]["voice"] == "Low"


def test_a_shop_pinned_on_a_map_says_where_it_is_and_who_has_been(a):
    camp = a._campaign
    shop = a.vault_save({"kind": "shop", "title": "The Rusty Anchor", "stock": [{"name": "Rope", "price": "1 gp", "qty": 2}]})
    m = a.new_map("Harbour")
    a.save_pin(m["id"], {"name": "The Rusty Anchor", "x": 0.4, "y": 0.6, "page": shop["id"]})
    assert a.vault_entry(shop["id"])["maps"] == ["Harbour"]
    s3, s7 = camp.create_session("Arrival", 3), camp.create_session("Back again", 7)
    a.save_plan(s3, f"## Docks\n:::vault {shop['id']}\n:::\n")
    a.save_plan(s7, f"## Docks\n:::vault {shop['id']}\n:::\n")
    html = a.live_scene(s7, "s1")
    assert "<dt>Where</dt><dd>Harbour</dd>" in html and "<dt>Visited</dt><dd>Session 3</dd>" in html


def test_a_vault_entry_never_takes_a_player_pages_name(a):
    camp = a._campaign
    camp.create_page(None, "John Doe")
    camp.write_page("John Doe", {"title": "John Doe", "tags": ["npc"]}, "A fighter.")
    camp.create_page(None, "Millbrook")
    camp.write_page("Millbrook", {"title": "Millbrook"}, "Home of [[John Doe]]. John drinks here.")
    before = dict(camp.link_names())
    a.vault_save({"kind": "npc", "title": "John Doe", "about": "John Doe", "fields": {"secret": "Owes the guild"}})
    names = dict(camp.link_names())
    assert names == before and names["John Doe"] == "John Doe" and names["John"] == "John Doe"
    assert camp._resolve_page("john doe") == "John Doe"
    assert [p["id"] for p in camp.read_page("John Doe")["backlinks"]["pages"]] == ["Millbrook"]
