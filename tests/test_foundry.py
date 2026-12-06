"""Foundry bridge: token, CORS preflight, events into the session log, outbox journals."""
import json
import sys
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))


def _req(url, method="GET", body=None, headers=None):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(url, data=data, method=method, headers=headers or {})
    try:
        with urllib.request.urlopen(r, timeout=5) as resp:
            raw = resp.read()
            return resp.status, dict(resp.headers), (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), json.loads(e.read() or b"null")


def test_bridge_round_trip(tmp_path, monkeypatch):
    monkeypatch.setenv("LORE_STUDIO_HOME", str(tmp_path / "home"))
    from studio import api as api_mod, campaign, devserver, foundry, recaps

    camp = campaign.create(tmp_path / "Camp", "Demo")
    a = api_mod.Api()
    a._campaign = camp
    sid = camp.create_session("The Sunken Crown", 1)
    camp.write_recording(sid, {"live_started": "2026-01-01 19:00:00"})
    server, url = devserver.serve(a, 0, background=True)
    try:
        base = url.rstrip("/")
        tok = a.foundry_info()["token"]
        origin = {"Origin": "http://100.64.0.5:30000"}

        # Preflight from a Foundry page on another origin
        code, hdr, _ = _req(base + "/foundry/events", "OPTIONS", headers={**origin, "Access-Control-Request-Private-Network": "true"})
        assert code == 204
        assert hdr["Access-Control-Allow-Origin"] == origin["Origin"]
        assert hdr["Access-Control-Allow-Private-Network"] == "true"
        assert "x-lore-token" in hdr["Access-Control-Allow-Headers"].lower()

        # Wrong token is refused
        code, _, _ = _req(base + "/foundry/hello", "POST", {"world": "x"}, {**origin, "Content-Type": "application/json", "X-Lore-Token": "nope"})
        assert code == 403

        h = {**origin, "Content-Type": "application/json", "X-Lore-Token": tok}
        code, _, body = _req(base + "/foundry/hello", "POST", {"world": "Test World", "user": "Gamemaster", "foundry": "14.369", "system": "dnd5e 5.3.1"}, h)
        assert code == 200 and body["ok"]
        assert a.foundry_status()["connected"] and a.foundry_status()["world"] == "Test World"

        events = [
            {"type": "roll", "time": "2026-01-01T19:05:30", "speaker": "John Doe", "flavor": "Athletics", "rolls": [{"formula": "1d20+5", "total": 17}]},
            {"type": "chat", "time": "2026-01-01T19:06:00", "speaker": "Jane Roe", "text": "I check the door"},
            {"type": "combat", "time": "2026-01-01T19:10:00", "round": 1, "turn": 0, "combatant": "Goblin"},
        ]
        code, _, body = _req(base + "/foundry/events", "POST", {"events": events}, h)
        assert code == 200 and body["saved"] == 3 and body["session"] == sid
        assert len(a.foundry_log(sid)) == 3
        text = foundry.log_text(camp, sid)
        assert "[00:05:30] John Doe rolled 1d20+5 = 17 (Athletics)" in text
        assert "Combat round 1, Goblin" in text
        (camp.session_dir(sid) / "transcript.json").write_text(json.dumps(
            {"segments": [{"start": 1, "end": 2, "speaker": "GM", "text": "Roll for it."}], "speakers": {}}))
        notes = recaps.build_inputs(camp, sid)["notes"]
        assert "From Foundry VTT" in notes and "John Doe rolled" in notes

        # Outbox: a page with a GM block, shared with players
        camp.write_page("people/john-doe", {"title": "John Doe"}, "A human fighter.\n\n:::gm\nSecretly a prince.\n:::\n")
        a.foundry_send_page("people/john-doe", True)
        a.foundry_send_page("people/john-doe", True)          # sending twice replaces the queued copy
        code, _, body = _req(base + "/foundry/outbox", "GET", headers={**origin, "X-Lore-Token": tok})
        assert code == 200 and len(body["actions"]) == 1
        act = body["actions"][0]
        assert act["name"] == "John Doe" and act["share"] and "human fighter" in act["html"] and "prince" not in act["html"]
        assert _req(base + "/foundry/outbox", "GET", headers={**origin, "X-Lore-Token": tok})[2]["actions"] == []

        # The normal API stays closed to other origins
        code, _, _ = _req(base + "/api/foundry_info", "POST", {}, {**origin, "Content-Type": "application/json"})
        assert code == 403
    finally:
        server.shutdown()


def test_install_module(tmp_path, monkeypatch):
    monkeypatch.setenv("LORE_STUDIO_HOME", str(tmp_path / "home"))
    from studio import foundry
    data = tmp_path / "FoundryVTT" / "Data"
    (data / "modules").mkdir(parents=True)
    (data / "worlds").mkdir()
    dest = Path(foundry.install_module(tmp_path / "FoundryVTT"))
    manifest = json.loads((dest / "module.json").read_text())
    assert manifest["id"] == "lore-studio-bridge" and (dest / "scripts" / "bridge.mjs").exists()
    try:
        foundry.install_module(tmp_path)
        raise AssertionError("should refuse a folder that isn't Foundry's Data")
    except ValueError:
        pass


def test_demo_campaign(tmp_path, monkeypatch):
    monkeypatch.setenv("LORE_STUDIO_HOME", str(tmp_path / "home"))
    from studio import api as api_mod, maps
    a = api_mod.Api()
    info = a.create_demo(str(tmp_path))
    camp = a._campaign
    assert camp.root.name == "The Sunken Crown (demo)"
    john = camp.read_page("Characters/John Doe")
    assert "fighter" in john["meta"]["tags"]
    assert any(p["id"] == "Locations/Westmarch" for p in john["links"]["pages"]) if "links" in john else True
    assert [p["id"] for p in camp.read_page("Locations/Millbrook")["backlinks"]["pages"]]
    sids = [s["id"] for s in camp.sessions()]
    assert len(sids) == 4
    assert "John Doe: I want to check the mud" in camp.transcript_text(sids[2])
    assert camp.read_draft(sids[2])["gm"].startswith("## Summary")
    assert any(t.get("suggestion") for t in camp.threads())
    assert len(maps.read(camp, "westmarch")["pins"]) == 5
    assert info


def test_live_mode_actions_through_the_module(tmp_path, monkeypatch):
    """Runs the real bridge module in Node against a fake Foundry world."""
    import base64
    import shutil
    import signal
    import subprocess
    import time
    if not shutil.which("node"):
        import pytest
        pytest.skip("needs node")
    monkeypatch.setenv("LORE_STUDIO_HOME", str(tmp_path / "home"))
    from studio import api as api_mod, devserver, foundry
    a = api_mod.Api()
    a.create_demo(str(tmp_path))
    server, url = devserver.serve(a, 0, background=True)
    root = Path(__file__).resolve().parent.parent
    proc = subprocess.Popen(["node", str(root / "tests/fixtures/fake_foundry.mjs"), url.rstrip("/"), a.foundry_info()["token"],
                             (root / "foundry/lore-studio-bridge/scripts/bridge.mjs").as_uri()],
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    try:
        for _ in range(60):
            if foundry.status()["connected"] and foundry.inventory()["actors"]:
                break
            time.sleep(0.1)
        inv = a.foundry_inventory()
        assert inv["connected"] and inv["tables"][0]["name"] == "Wild Magic" and inv["actors"][0]["cr"] == 0.25
        assert foundry.status()["origin"] == "http://100.64.0.5:30000"
        t0 = time.time()
        r = a.foundry_roll_table("t1")
        assert r == {"table": "Wild Magic", "total": 7, "results": ["You turn blue."]} and time.time() - t0 < 3   # long polling: quick
        s = a.foundry_actor("a1")
        assert s["ac"] == 15 and s["hp_max"] == 7 and s["abilities"]["dex"]["mod"] == 2 and s["items"][0]["desc"] == "Slash."
        assert a.foundry_place("a1", 3, True) == {"placed": 3, "scene": "The Cellar"}
        a.foundry_open_sheet("a1")
        a.foundry_scene("s1", "activate")
        r = a.foundry_playlist("p1", "so1", "play")
        rain = r["playlists"][0]["sounds"][0]
        assert rain["playing"] and rain["path"] == "music/Rain.ogg" and 0 < rain["volume"] <= 1
        # music: next and previous track, pause and resume, play mode, volume, a private preview
        r = a.foundry_playlist_step("p1", 1)
        assert [so["name"] for so in r["playlists"][0]["sounds"] if so["playing"]] == ["Thunder"]
        r = a.foundry_playlist_step("p1", -1)
        assert [so["name"] for so in r["playlists"][0]["sounds"] if so["playing"]] == ["Rain"]
        r = a.foundry_playlist("p1", "so1", "pause")
        assert r["playlists"][0]["sounds"][0]["paused"] and not r["playlists"][0]["sounds"][0]["playing"]
        r = a.foundry_playlist("p1", "so1", "play")
        assert r["playlists"][0]["sounds"][0]["playing"] and not r["playlists"][0]["sounds"][0]["paused"]
        assert a.foundry_playlist_mode("p1", 1)["playlists"][0]["mode"] == 1
        r = a.foundry_playlist_mode("p1", -1)   # soundboard: no playNext in Foundry, the bridge steps itself
        r = a.foundry_playlist_step("p1", 1)
        assert [so["name"] for so in r["playlists"][0]["sounds"] if so["playing"]] == ["Thunder"]
        r = a.foundry_sound_volume("p1", "so2", 0.8)
        assert abs(r["playlists"][0]["sounds"][1]["volume"] - 0.8) < 0.01
        assert a.foundry_preview_sound("p1", "so3") == {"previewing": True}
        assert a.foundry_preview_sound(stop=True) == {"previewing": False}
        assert a.foundry_stop_sounds()["playlists"][0]["playing"] is False
        try:
            a.foundry_playlist_mode("p1", 7)
            raise AssertionError("should fail")
        except foundry.FoundryError as e:
            assert "playlist mode" in str(e)
        a.foundry_playlist("p1", "so1", "play")
        try:
            a.foundry_actor("nope")
            raise AssertionError("should fail")
        except foundry.FoundryError as e:
            assert "isn't in this world" in str(e)
        png = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")
        x = a.handout_save({"title": "Wanted: John Doe", "text": "Reward: **50 gold**"}, {"data_url": "data:image/png;base64," + base64.b64encode(png).decode()})
        x = a.handout_foundry(x["id"])
        assert x["shown"][0]["to"] == "foundry"
        # monster maker: from a world creature, from a compendium, and back to Foundry
        gob = a.monster_new("foundry", "a1")
        assert gob["name"] == "Goblin" and gob["ac"] == 15 and gob["saves"] == {"dex": 4} and gob["skills"] == {"stealth": 6}
        assert gob["actions"][0]["desc"] == "Melee Weapon Attack: +4 to hit. Hit: 5 (1d6 + 2) slashing damage." and gob["foundry_id"] == "a1"
        packs = a.foundry_actor_packs()
        assert packs[0]["title"] == "My Bestiary" and packs[0]["entries"][0]["name"] == "Ogre"
        ogre = a.monster_new("pack", "world.bestiary|og1", name="Bog Ogre")
        assert ogre["size"] == "Large" and ogre["hp"] == 59 and ogre["speed"] == {"walk": 40} and not ogre["foundry_id"]
        r = a.monster_to_foundry(ogre["id"])
        assert r["created"] and a.monster(ogre["id"])["foundry_id"] == r["id"]
        a.monster_save({**a.monster(ogre["id"]), "actions": [{"name": "Club", "desc": "Melee Weapon Attack: +6 to hit. Hit: 13 (2d8 + 4) bludgeoning damage."}]})
        assert a.monster_to_foundry(ogre["id"])["created"] is False                          # the same actor, updated
        # party page: a linked sheet, and fixing its hit points
        p = a.party_save({"character": "Jane Roe", "player": "Alex", "backstory": "Raised by librarians.", "plans": "Her mentor returns in act 3.",
                          "foundry_id": "pc1"})
        p = a.party_sync(p["id"])
        assert p["sheet"]["classes"] == "Wizard 5" and p["sheet"]["background"] == "Sage" and p["level"] == "5"
        chk = next(x for x in a.party()["party"] if x["id"] == p["id"])["hp_check"]
        assert chk["foundry_max"] == 75 and chk["without_bonus"] == 6 + 4 + 3 + 0 + 4 + 2 * 5
        assert any("level 4 has no hit points" in x for x in chk["problems"]) and any("bonus of 40" in x for x in chk["notes"])
        assert a.monster_party_target("hard", 1)["party"] == [5]
        a.party_fix_hp(p["id"], {"class_hp": {"cls1": {"4": "avg"}}, "bonus_overall": ""})
        # the HP fixer on a homebrew class with max HP set by hand (what went wrong for a real character)
        m = a.party_save({"character": "Mara Vey", "foundry_id": "pc2"})
        m = a.party_sync(m["id"])
        chk = next(x for x in a.party()["party"] if x["id"] == m["id"])["hp_check"]
        assert chk["problems"] == [] and any("homebrew" in n for n in chk["notes"]) and chk["foundry_max"] == 84
        try:                                                    # stopping the override would leave 0 max HP: refused, nothing changed
            a.party_fix_hp(m["id"], {"override": None})
            raise AssertionError("should refuse")
        except Exception as e:
            assert "0 max HP, so nothing was changed" in str(e)
        assert a.party_sync(m["id"])["sheet"]["hp_max"] == 84
        r = a.party_fix_hp(m["id"], {"override": 76})        # set exactly
        assert r["sheet"]["hp_max"] == 76 and r["hp_backup"]["override"] == 84
        r = a.party_fix_hp(m["id"], {"class_hp": {"cls2": {str(n): "avg" for n in range(1, 9)}}, "override": None})   # level by level, record added
        assert r["sheet"]["hp_max"] == 6 * 8 + 3 * 8 and r["sheet"]["hp_detail"]["classes"][0]["has_record"]
        r = a.party_undo_hp(m["id"])                             # back to the hand-set 76, the added record removed
        assert r["sheet"]["hp_max"] == 76 and not r["sheet"]["hp_detail"]["classes"][0]["has_record"] and "hp_backup" not in r
        # features & scaling on a homebrew fighter imported with broken scaling
        rm = a.party_save({"character": "Riley Moss", "foundry_id": "pc3"})
        fx = a.party_features(rm["id"])
        assert [s["current"] for s in fx["scales"]] == ["d8", "5"] and fx["counts"] == {"problem": 1, "suggestion": 2}
        feats = {f["name"]: f for f in fx["features"]}
        parry = feats["Parry"]["issues"][0]
        assert parry["level"] == "problem" and "@scale.fighter.exploit-die" in parry["text"]
        assert parry["fix"][0]["formula"] == "@scale.alternate-fighter.exploit-die + @abilities.dex.mod"
        assert feats["Exploit Dice"]["issues"][0]["fix"] == [{"op": "uses", "item": "ft1", "max": "@scale.alternate-fighter.exploit-dice"}]
        trip = feats["Trip"]["issues"][0]                       # found from "Expend an Exploit Die" in its description
        assert trip["fix"][0]["formula"] == "@scale.alternate-fighter.exploit-die" and "desc" not in feats["Trip"]
        r = a.party_features_fix(rm["id"], [c for f in fx["features"] for i in f["issues"] if i.get("fix") for c in i["fix"]])
        assert r["counts"] == {"problem": 0, "suggestion": 0} and r["undo"] == 1
        feats = {f["name"]: f for f in r["features"]}
        assert feats["Exploit Dice"]["uses_total"] == 5 and feats["Parry"]["formulas"][0]["resolved"] == "d8 + 3"
        # a new scale value, then undo it
        r = a.party_features_fix(rm["id"], [{"op": "scale", "item": "cls3", "scale": {"title": "Second Wind", "type": "dice", "scale": {"1": "1d10", "5": "2d10"}}}])
        assert any(s["ref"] == "@scale.alternate-fighter.second-wind" and s["current"] == "2d10" for s in r["scales"])
        try:
            a.party_features_fix(rm["id"], [{"op": "scale", "item": "cls3", "scale": {"title": "Bad", "type": "dice", "scale": {"1": "lots"}}}])
            raise AssertionError("should refuse")
        except Exception as e:
            assert "isn't a die" in str(e)
        r = a.party_features_undo(rm["id"])
        assert len(r["scales"]) == 2 and r["undo"] == 1
        # an imported die-type scale switched to a plain count
        # (it was d6 at 2 and d8 at 7: level 7 must not survive empty, or Riley, at 7, would have no value)
        r = a.party_features_fix(rm["id"], [{"op": "scale", "item": "cls3", "adv_id": "sv1", "scale": {"title": "Exploit Die", "identifier": "exploit-die", "type": "number", "scale": {"2": "2", "4": "3"}}}])
        sv = next(s for s in r["scales"] if s["adv_id"] == "sv1")
        assert sv["type"] == "number" and sv["current"] == "3" and sv["scale"] == {"2": "2", "4": "3"} and not sv["issues"]
        r = a.party_features_undo(rm["id"])
        # encounters: send every monster (free-rules ones become yours first), then place their tokens
        enc = a.encounter_save({"name": "Bog fight", "groups": [{"kind": "monster", "ref": ogre["id"], "count": 1}, {"kind": "srd", "ref": "giant-frog", "count": 3}]})
        try:
            a.encounter_place(enc["id"])
            raise AssertionError("should ask to send first")
        except Exception as e:
            assert "Send Giant Frog to Foundry first" in str(e)
        sent = a.encounter_to_foundry(enc["id"])
        assert [x["name"] for x in sent] == ["Bog Ogre", "Giant Frog"] and sent[1]["created"]
        assert all(g["kind"] == "monster" for g in a.encounter(enc["id"])["encounter"]["groups"])
        assert a.encounter_place(enc["id"]) == {"placed": 4}
        # shop sales: the item lands on the buyer's sheet and the price comes off their coins
        assert a.foundry_buyers() == [{"id": "pc1", "name": "Jane Roe", "group": False, "funds": 1000}, {"id": "grp1", "name": "The Party", "group": True, "funds": 100}]
        assert a.foundry_sell("pc1", "rope", "1 gp 5 sp") == {"buyer": "Jane Roe", "item": "Rope", "from": "world", "paid": 150, "short": 0}
        assert a.foundry_sell("pc1", "Rope", "a favour")["paid"] == 0                      # a second one stacks; no coins for a favour
        assert a.foundry_sell("grp1", "Kitty Food", "5 gp") == {"buyer": "The Party", "item": "Kitty Food", "from": "new", "paid": 100, "short": 400}
        time.sleep(1.0)
    finally:
        proc.send_signal(signal.SIGTERM)
        out, err = proc.communicate(timeout=10)
        server.shutdown()
    report = json.loads(out.strip().splitlines()[-1])
    assert len(report["tokens"]) == 3 + 4 and report["tokens"][0]["hidden"] is True
    assert report["shop"] == {"jane": {"pp": 0, "gp": 8, "ep": 0, "sp": 5, "cp": 0}, "bought": [["Rope", 2, 10]],
                              "party": {"pp": 0, "gp": 0, "ep": 0, "sp": 0, "cp": 0}, "partyGot": ["Kitty Food"]}
    assert report["sheetOpened"] == ["a1"] and report["sound"] is True and report["active"] is True
    assert any(l.startswith("upload lore-studio-handouts/") for l in report["log"])
    assert "playNext 1" in report["log"] and "preview music/Wind.ogg push=false" in report["log"] and "preview stopped" in report["log"]
    assert "journal Wanted: John Doe pages=image+text" in report["log"] and "show Wanted: John Doe force" in report["log"]
    assert report["riley"]["trip"][0]["custom"] == {"enabled": True, "formula": "@scale.alternate-fighter.exploit-die"}
    assert report["riley"]["dice"]["max"] == "@scale.alternate-fighter.exploit-dice" and report["riley"]["adv"] == ["exploit-die", "exploit-dice"]
    assert report["mara"]["max"] == 76 and report["mara"]["override"] == 76 and len(report["mara"]["adv"]) == 1
    assert report["created"][0]["name"] == "Bog Ogre" and report["created"][0]["cr"] == 2
    assert "Club" in report["created"][0]["items"] and len(report["created"][0]["items"]) == 1   # old Lore Studio features replaced
    assert any(l.startswith("create actor Bog Ogre in f") for l in report["log"])
    assert 'wizard hp {"1":"max","2":"avg","3":3,"4":"avg","5":"avg"}' in report["log"]
    assert any(l.startswith("jane ") and '"system.attributes.hp.bonuses.overall":""' in l for l in report["log"])


def test_scenery_runs_against_a_fake_foundry():
    """The bridge's scenery.mjs: fit to 1920x1080, time-of-day backgrounds and sounds, Calendaria weather to FXMaster."""
    import json
    import shutil
    import subprocess
    if not shutil.which("node"):
        import pytest
        pytest.skip("needs node")
    root = Path(__file__).resolve().parent.parent
    out = subprocess.run(["node", str(root / "tests/fixtures/fake_scenery.mjs"),
                          (root / "foundry/lore-studio-bridge/scripts/scenery.mjs").as_uri()],
                         capture_output=True, text=True, timeout=30)
    assert out.returncode == 0, out.stderr
    r = json.loads(out.stdout)
    assert r["fitted"] == {"width": 1920, "height": 1080, "padding": 0, "grid": 0, "fit": "cover"}
    assert r["noon"] == {"bg": "assets/sky_day.jpg", "weather": ["rain+clouds"], "phase": "day"}
    assert r["dusk"] == {"bg": "assets/sky_day.jpg", "phase": "dusk"}          # no _dusk file, so day stays up
    assert r["night"] == {"bg": "assets/sky_night.jpg", "sound": "sounds/forest_night.ogg", "phase": "night", "flag": None}
    assert "stop apiMacro_rain_0,apiMacro_clouds_1" in r["log"]                # clear weather stops the rain
    assert [x["daypart"] for x in r["reports"]] == ["dusk", "night"] and r["reports"][-1]["weather"] == "Clear"
    assert r["shown"] == {"name": "Sky"} and "activate" in r["log"]
    clouds = next(o for o in r["playedOptions"] if o["type"] == "clouds")     # 40% strength by default
    assert clouds == {"type": "clouds", "speed": 0.16, "density": 0.2, "alpha": 0.64}


def test_scene_lines_in_the_foundry_log_say_when_and_where(tmp_path, monkeypatch):
    monkeypatch.setenv("LORE_STUDIO_HOME", str(tmp_path / "home"))
    from studio import api as api_mod, foundry
    a = api_mod.Api()
    a.create_demo(str(tmp_path))
    camp = a._campaign
    sid = camp.sessions()[0]["id"]
    foundry.log_events(camp, sid, [{"type": "scene", "time": "2026-11-23T10:00:00Z", "scene": "Qamara Oasis",
                                    "daypart": "dusk", "date": "3rd of Culmen", "weather": "Sandstorm"}])
    assert "Foundry scene: Qamara Oasis (dusk, 3rd of Culmen, Sandstorm)" in foundry.log_text(camp, sid)


def test_pages_link_to_a_foundry_scene(tmp_path, monkeypatch):
    monkeypatch.setenv("LORE_STUDIO_HOME", str(tmp_path / "home"))
    from studio import api as api_mod
    a = api_mod.Api()
    a.create_demo(str(tmp_path))
    body = a.lore_page("Locations/Millbrook")["body"]
    assert a.set_page_scene("Locations/Millbrook", "Millbrook at Dusk")["meta"]["scene"] == "Millbrook at Dusk"
    p = a.set_page_scene("Locations/Millbrook", None)
    assert "scene" not in p["meta"] and p["body"] == body


def test_scenery_sounds_follow_scene_weather_and_time():
    """soundscape.mjs: scene ambience with day/night files, weather sounds with fallbacks, and the menu builds."""
    import json
    import shutil
    import subprocess
    if not shutil.which("node"):
        import pytest
        pytest.skip("needs node")
    root = Path(__file__).resolve().parent.parent
    out = subprocess.run(["node", str(root / "tests/fixtures/fake_soundscape.mjs"),
                          (root / "foundry/lore-studio-bridge/scripts/soundscape.mjs").as_uri()],
                         capture_output=True, text=True, timeout=30)
    assert out.returncode == 0, out.stderr
    r = json.loads(out.stdout)
    # noon, raining: the forest loop at half of half volume, and the rain sound
    assert r["noon"] == ["play sounds/forest_day.ogg loop", "fade sounds/forest_day.ogg 0.25", "play sounds/rain.ogg loop", "fade sounds/rain.ogg 0.4"]
    # night, sandstorm (no sound of its own): forest_night fades in, rain fades out, wind takes over
    assert r["night"] == ["fade sounds/forest_day.ogg 0", "play sounds/forest_night.ogg loop", "fade sounds/forest_night.ogg 0.25",
                          "fade sounds/rain.ogg 0", "play sounds/wind.ogg loop", "fade sounds/wind.ogg 0.5"]
    assert r["clear"] == ["fade sounds/wind.ogg 0"]
    assert r["menu"] is True


def test_columns_in_a_lore_page_are_laid_out_one_after_the_other_in_a_journal():
    from studio import foundry
    html = foundry.md_to_html("Intro\n\n:::columns\n:::col North\nHills\n\n:::callout\nCold\n:::\n:::\n:::col\nMarsh\n:::\n:::\n\nAfter")
    assert ":::" not in html and "<b>North</b>" in html.replace("strong", "b")
    assert html.index("Hills") < html.index("Cold") < html.index("Marsh") < html.index("After") and "<blockquote>" in html
