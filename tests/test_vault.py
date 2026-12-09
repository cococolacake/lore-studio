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
    # a shop that restocks is full again each session, and still runs out during one
    with pytest.raises(campaign.CampaignError):
        a.vault_sell(shop["id"], "Rope", sid)                                                       # session 7 already bought both
    s8 = a._campaign.create_session("Back again", 8)
    a.save_plan(s8, f"## Market\n:::vault {shop['id']}\n:::\n")
    assert "2 left" in a.live_scene(s8, "s1")
    sold = a.vault_sell(shop["id"], "Rope", s8)
    assert sold["left"] == 1 and sold["stock"][0]["qty"] == 2 and "1 left" in a.live_scene(s8, "s1")
    a.vault_sell(shop["id"], "Rope", s8)
    assert "sold out" in a.live_scene(s8, "s1")
    assert [vault.price_cp(x) for x in ("50 gp", "1,200 gp 5 sp", "2pp and 3 cp", "a favour", "5", "")] == [5000, 120050, 2003, None, None, None]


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


def test_a_shops_page_keeps_what_isnt_stock_or_sales(a):
    camp = a._campaign
    shop = a.vault_save({"kind": "shop", "title": "The Rusty Anchor", "notes": "Intro.\n\n## Sold out specials\nAsk about the dragon egg.",
                         "stock": [{"name": "Sword | Shield", "price": "5 gp", "qty": 3}]})
    assert shop["stock"] == [{"name": "Sword / Shield", "price": "5 gp", "qty": 3}] and shop["sold"] == [] and "dragon egg" in shop["notes"]
    page = camp.read_page(shop["id"])
    camp.write_page(shop["id"], page["meta"], page["body"] + "\n## Sold\n- Session 1: sold Rope\nA note under the sales.\n\n## Rumours\nThe owner is a spy.\n- She meets a contact at night\n")
    after = a.vault_sell(shop["id"], "Sword / Shield")
    assert after["sold"] == ["Session 1: sold Rope", "Sold Sword / Shield"] and after["stock"][0]["qty"] == 2
    body = camp.read_page(shop["id"])["body"]
    assert "A note under the sales." in body and "## Rumours\nThe owner is a spy.\n- She meets a contact at night" in body and "dragon egg" in body
    camp.write_page(shop["id"], page["meta"], "- Potion | 5 gp | \u00b2\n")
    assert a.vault_entry(shop["id"])["stock"] == [{"name": "Potion", "price": "5 gp", "qty": None}]
    assert a.vault_save({"kind": "shop", "title": "Long", "fields": {"owner": "x" * 300}})["owner_title"] == "x" * 300


def test_only_shops_sell_and_notes_stay_inside_their_card(a):
    camp = a._campaign
    npc = a.vault_save({"kind": "npc", "title": "Jane Roe", "fields": {"look": "Scarred chin"},
                        "notes": "Mood: sour\n- Likes cake\n\n## History\nGrew up on the docks.\n:::gm\nhidden\n:::"})
    with pytest.raises(campaign.CampaignError):
        a.vault_sell(npc["id"], "Likes cake")
    with pytest.raises(campaign.CampaignError):
        a.save_npc_card(a.vault_save({"kind": "shop", "title": "Stall", "stock": [{"name": "Rope"}]})["id"], {"look": "x"})
    sid = camp.create_session("Night", 1)
    a.save_plan(sid, f"## Opening\n:::vault {npc['id']}\n:::\n\n## Second\nMore.\n")
    assert [s["title"] for s in a.live_state(sid)["scenes"]] == ["Opening", "Second"]          # a heading in the notes isn't a scene
    html = a.live_scene(sid, "s1")
    assert "<h3>History</h3>" in html and "<li>Likes cake</li>" in html and "class=stock" not in html and "<dt>Mood</dt>" not in html
    assert ":::" not in html.split("</style>")[1]


def test_what_players_get_leaves_out_nested_gm_blocks_and_vault_pins(a):
    from studio import recaps
    md = "Public.\n\n:::gm\nS1\n:::callout Plot\ninner\n:::\nThe mayor is the killer.\n:::\n\nAlso public.\n\n:::gm\nlast\n:::\n"
    assert recaps.strip_gm(md).split() == ["Public.", "Also", "public."]
    camp = a._campaign
    shop = a.vault_save({"kind": "shop", "title": "The Rusty Anchor"})
    m = a.new_map("Harbour", {"data_url": "data:image/png;base64,iVBORw0KGgo=", "filename": "harbour.png"})
    a.save_pin(m["id"], {"name": "Secret shop", "x": 0.4, "y": 0.6, "page": shop["id"]})
    a.save_pin(m["id"], {"name": "Lighthouse", "x": 0.1, "y": 0.2})
    from studio import playersite
    out = camp.root / "site-out"
    playersite.build(camp, out_dir=out, log=lambda *x: None)
    data = "".join(f.read_text(encoding="utf-8", errors="replace") for f in out.rglob("*") if f.suffix in (".js", ".html", ".json"))
    assert "Lighthouse" in data and "Secret shop" not in data and "Rusty Anchor" not in data


def test_a_shops_card_lists_what_it_sold_this_session(a):
    camp = a._campaign
    shop = a.vault_save({"kind": "shop", "title": "Stall", "stock": [{"name": "Rope", "price": "1 gp"}, {"name": "Oil", "price": "5 sp", "qty": 1}]})
    s1, s2 = camp.create_session("One", 1), camp.create_session("Two", 2)
    for sid in (s1, s2):
        a.save_plan(sid, f"## Market\n:::vault {shop['id']}\n:::\n")
    a.vault_sell(shop["id"], "Rope", s1)
    a.vault_sell(shop["id"], "Rope", s1)
    a.vault_sell(shop["id"], "Oil", s1)
    assert "<dt>Sold</dt><dd>Rope ×2, Oil</dd>" in a.live_scene(s1, "s1") and "<dt>Sold</dt>" not in a.live_scene(s2, "s1")


def test_putting_stock_back(a):
    camp = a._campaign
    shop = a.vault_save({"kind": "shop", "title": "Stall", "stock": [{"name": "Rope", "price": "1 gp", "qty": 3}, {"name": "Oil", "qty": 1}]})
    sid = camp.create_session("One", 1)
    for item in ("Rope", "Rope", "Oil"):
        a.vault_sell(shop["id"], item, sid)
    back = a.vault_put_back(shop["id"], sid, "Rope")
    assert back["stock"][0]["qty"] == 2 and back["sold"] == ["Session 1: sold Rope", "Session 1: sold Oil"]
    back = a.vault_put_back(shop["id"], sid)                                       # everything from this session
    assert [s["qty"] for s in back["stock"]] == [3, 1] and back["sold"] == []
    assert a.vault_put_back(shop["id"], sid, "Rope")["stock"][0]["qty"] == 4          # nothing to take back: one more in stock
    a.vault_save({**back, "restocks": True})
    a.vault_sell(shop["id"], "Oil", sid)
    again = a.vault_put_back(shop["id"], sid, "Oil")
    assert again["sold"] == [] and again["stock"][1]["qty"] == 1                   # a restocking shop's numbers don't move


def test_places_and_factions_have_their_own_folders_and_fields(a):
    place = a.vault_save({"kind": "place", "title": "The Old Mill", "fields": {"look": "Low beams", "secret": "A cellar door", "voice": "ignored"}})
    faction = a.vault_save({"kind": "faction", "title": "The Lantern Guild", "fields": {"wants": "The river trade"}})
    assert place["id"].startswith("GM Vault/Places/") and place["fields"] == {"look": "Low beams", "who": "", "secret": "A cellar door"}
    assert faction["id"].startswith("GM Vault/Factions/") and faction["fields"]["wants"] == "The river trade"
    assert a._camp().read_page(place["id"])["meta"]["visibility"] == "gm"


def test_a_picture_dropped_in_a_lore_page_is_kept_in_the_campaign(a):
    png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
    url = a.add_lore_image(png)
    assert url.startswith("/c/images/") and (a._camp().root / url[3:]).exists()
    assert a.add_lore_image(png) == url                      # the same picture twice is one file
    with pytest.raises(campaign.CampaignError):
        a.add_lore_image("data:text/html;base64,PGI+")


def test_a_shops_notes_can_hold_lists(a):
    camp = a._campaign
    notes = "Smells of tar.\n\n- Closed on holy days\n- Haggles with dwarves"
    shop = a.vault_save({"kind": "shop", "title": "The Rusty Anchor", "notes": notes, "stock": [{"name": "Rope", "price": "1 gp", "qty": 2}]})
    assert shop["notes"] == notes and shop["stock"] == [{"name": "Rope", "price": "1 gp", "qty": 2}]
    assert "## Stock\n- Rope | 1 gp | 2" in camp.read_page(shop["id"])["body"]
    sold = a.vault_sell(shop["id"], "Rope")
    assert sold["notes"] == notes and sold["stock"][0]["qty"] == 1 and sold["sold"] == ["Sold Rope"]
    assert a.vault_save({**sold, "stock": []})["notes"] == notes                      # with nothing for sale, the lists are still notes
    # a page written before "## Stock" is read as it always was: every list line above "## Sold" is stock
    camp.write_page(shop["id"], camp.read_page(shop["id"])["meta"], "Smells of tar.\n\n- Rope | 1 gp | 2\n")
    assert a.vault_entry(shop["id"])["stock"] == [{"name": "Rope", "price": "1 gp", "qty": 2}] and a.vault_entry(shop["id"])["notes"] == "Smells of tar."


def test_sessions_with_the_same_number_keep_their_own_sales(a):
    camp = a._campaign
    shop = a.vault_save({"kind": "shop", "title": "The Rusty Anchor", "restocks": True, "stock": [{"name": "Rope", "price": "1 gp", "qty": 1}]})
    one = camp.create_session("Market Day", 3)
    a.vault_sell(shop["id"], "Rope", one)
    two = camp.create_session("Market Night", 3)                                      # a second session 3, made after the first one's sale
    assert a.vault_sell(shop["id"], "Rope", two)["left"] == 0                         # the shop restocked: this session hasn't bought any
    assert a.vault_entry(shop["id"])["sold"] == ["Session 3: sold Rope", f"Session 3 ({two}): sold Rope"]
    with pytest.raises(campaign.CampaignError):
        a.vault_sell(shop["id"], "Rope", one)                                         # the first session's own sale still counts as its own
    assert a.vault_put_back(shop["id"], one, "Rope")["sold"] == [f"Session 3 ({two}): sold Rope"]
    assert a.vault_put_back(shop["id"], two)["sold"] == []


def test_a_shops_stock_ends_at_the_next_heading(a):
    camp = a._campaign
    shop = a.vault_save({"kind": "shop", "title": "The Rusty Anchor", "stock": [{"name": "Rope", "price": "1 gp", "qty": 2}]})
    camp.write_page(shop["id"], camp.read_page(shop["id"])["meta"], "Intro.\n\n## Stock\n- Rope | 1 gp | 2\n\n## Secrets\n- The owner is a spy\n")
    assert [s["name"] for s in a.vault_entry(shop["id"])["stock"]] == ["Rope"]
    sold = a.vault_sell(shop["id"], "Rope")
    assert [s["name"] for s in sold["stock"]] == ["Rope"] and "## Secrets\n- The owner is a spy" in sold["notes"]
