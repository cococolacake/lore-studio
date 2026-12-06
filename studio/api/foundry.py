"""Foundry VTT: the bridge module, sending pages and recaps, live-mode actions and the music downloader."""
from pathlib import Path

from .. import campaign, foundry, music, recipes, settings, vault
from ..util import Task, open_in_explorer


def _music(result):
    """Sound actions answer with the playlists as they are now: keep Lore Studio's copy current with them."""
    if isinstance(result, dict) and isinstance(result.get("playlists"), list):
        foundry.set_inventory({"playlists": result["playlists"]})
    return result


class FoundryApi:
    # ---- Foundry ---------------------------------------------------------------------------------

    def foundry_info(self):
        return {"token": foundry.token(), "url": self._base_url or "http://127.0.0.1:42012", "status": foundry.status(),
                "module_version": foundry.module_version(), "data_dirs": foundry.default_data_dirs()}

    def foundry_status(self):
        return foundry.status()

    def foundry_new_token(self):
        settings.save({"foundry_token": ""})
        return self.foundry_info()

    def foundry_install(self, data_dir):
        return foundry.install_module(data_dir)

    def foundry_send_page(self, pid, share=True):
        c = self._camp()
        p = c.read_page(pid)
        if share and p["meta"].get("visibility") == "gm":
            share = False
        html = foundry.md_to_html(p["body"], player_safe=bool(share))
        return foundry.push_journal(f"page:{pid}", p["meta"].get("title") or pid, html, share)

    def foundry_send_recap(self, sid):
        c = self._camp()
        s = c.read_session(sid)
        text = c.player_recap(sid) or s["recap"]
        if not text.strip():
            raise campaign.CampaignError("This session has no recap yet.")
        html = foundry.md_to_html(text, player_safe=True)
        return foundry.push_journal(f"recap:{sid}", f"Session {s['number']}: {s['title']}", html, True, folder="Lore Studio · Recaps")

    # live-mode extras: everything below asks the GM's Foundry and waits for the answer
    def foundry_inventory(self):
        return foundry.inventory()

    def foundry_refresh(self):
        foundry.set_inventory(foundry.request("inventory") or {})
        return foundry.inventory()

    def foundry_roll_table(self, tid, private=False):
        return foundry.request("roll_table", {"id": tid, "private": bool(private)})

    def foundry_actor(self, aid):
        return foundry.request("actor", {"id": aid})

    def foundry_open_sheet(self, aid):
        return foundry.request("open_sheet", {"id": aid})

    def foundry_place(self, aid, count=1, hidden=False):
        return foundry.request("place_actor", {"id": aid, "count": int(count), "hidden": bool(hidden)})

    def foundry_scene(self, sid, mode="view"):
        return foundry.request("scene", {"id": sid, "mode": mode})

    def foundry_scenery(self, sid):
        """Move the players to a scene, crossfading into it."""
        return foundry.request("scenery", {"id": sid})

    def set_page_scene(self, pid, scene=None):
        """Link a lore page to a Foundry scene by name (None unlinks it)."""
        camp = self._camp()
        page = camp.read_page(pid)
        meta = dict(page["meta"])
        if scene:
            meta["scene"] = str(scene)
        else:
            meta.pop("scene", None)
        camp.write_page(pid, meta, page["body"])
        return camp.read_page(pid)

    def foundry_playlist(self, pid, sound=None, action="play"):
        return _music(foundry.request("playlist", {"id": pid, "sound": sound, "action": action}))

    def foundry_stop_sounds(self):
        return _music(foundry.request("stop_all_sounds"))

    def foundry_playlist_step(self, pid, direction=1):
        """The next track (direction 1) or the previous one (-1)."""
        return _music(foundry.request("playlist_step", {"id": pid, "direction": -1 if int(direction) < 0 else 1}))

    def foundry_playlist_mode(self, pid, mode):
        """-1 soundboard only, 0 in order, 1 shuffle, 2 all at once (Foundry's playlist modes)."""
        return _music(foundry.request("playlist_mode", {"id": pid, "mode": int(mode)}))

    def foundry_sound_volume(self, pid, sound, volume):
        return _music(foundry.request("sound_volume", {"id": pid, "sound": sound, "volume": max(0.0, min(1.0, float(volume)))}))

    def foundry_preview_sound(self, pid=None, sound=None, volume=None, stop=False):
        """Play a track in the GM's Foundry tab only, so the players don't hear it."""
        args = {"id": pid, "sound": sound, "stop": bool(stop)}
        if volume is not None:
            args["volume"] = max(0.0, min(1.0, float(volume)))
        return foundry.request("preview_sound", args)

    def foundry_buyers(self):
        """Who a shop can sell to: the players' characters and group sheets, with what they can spend (in copper)."""
        return foundry.request("buyers")

    def foundry_sell(self, buyer, name, price=""):
        """Hand an item to a character or group sheet in Foundry and take its price from their coins.
        A price that isn't coins ("a favour") hands the item over and takes nothing."""
        return foundry.request("sell_item", {"buyer": buyer, "name": name, "cost": vault.price_cp(price)})

    def price_cp(self, price):
        return vault.price_cp(price)

    def foundry_log(self, sid):
        return foundry.read_log(self._camp(), sid, limit=500)

    # ---- Fabricate crafting recipes -----------------------------------------------------------

    def fabricate_systems(self):
        return foundry.request("fabricate_systems")

    def fabricate_search(self, query):
        return foundry.request("fabricate_search", {"query": str(query or "").strip()}, timeout=60)

    def _recipe_page(self, pid):
        camp = self._camp()
        page = camp.read_page(pid)
        found = recipes.parse(page["body"])
        if not found:
            raise campaign.CampaignError("This page has no recipes yet. Start each recipe with a ## heading.")
        return camp, page, found

    def fabricate_prepare(self, pid, system_id):
        """Match every name on a recipe page to Foundry items, for the review screen."""
        camp, page, found = self._recipe_page(pid)
        if page["meta"].get("fabricate-system") != system_id:
            camp.write_page(pid, {**page["meta"], "fabricate-system": system_id}, page["body"])
        items = list(dict.fromkeys(n["name"] for r in found for n in r["makes"] + r["needs"]))
        tools = list(dict.fromkeys(t for r in found for t in r["tools"]))
        known = recipes.load_state(camp)["picks"].get(system_id, {})
        res = foundry.request("fabricate_resolve", {"system": system_id, "items": items, "tools": tools,
                                                    "known": list(set(known.values()))}, timeout=180)
        units, tiers, ok = res["units"], res["tiers"], res["known"]

        rows = []
        for kind, names in (("item", items), ("tool", tools)):
            for name in names:
                if kind == "item" and (recipes.currency_unit(name, units) or name.lower() in recipes.COINS):
                    continue
                cands = res["items" if kind == "item" else "tools"].get(name) or []
                remembered = ok.get(known.get(recipes.pick_key(kind, name)))
                if remembered and remembered["uuid"] not in {c["uuid"] for c in cands}:
                    cands = [remembered, *cands]
                # blank items (from "Create a new item") lose to any real item with the same name
                real = [c for c in cands if not c.get("blank")]
                pool = real or cands
                if remembered and remembered.get("blank") and real:
                    remembered = None
                pick = (remembered or next((c for c in pool if c.get("component")), None)
                        or (pool[0] if len(pool) == 1 else None))
                rows.append({"key": recipes.pick_key(kind, name), "kind": kind, "name": name, "candidates": cands,
                             "pick": pick["uuid"] if pick else None})

        checks = [{"name": c, "tier": recipes.match_tier(c, tiers)} for c in dict.fromkeys(r["check"] for r in found if r["check"])]
        problems = [f"{r['name']} has no Makes line, so it can't be sent." for r in found if not r["makes"]]
        coins = sorted({c for r in found for part in ("needs", "makes") for c in recipes.split_coins(r[part], units)[2]})
        if coins:
            problems.append(f"Fabricate has no currency unit for {', '.join(coins)}, so those amounts are left out. Add it in Fabricate (Rules & Resources, Currency), "
                            "and turn on Currency for this crafting system.")
        return {"system": res["system"], "units": units, "tiers": tiers, "rows": rows, "checks": checks, "problems": problems,
                "recipes": [{"name": r["name"], "check": r["check"]} for r in found]}

    def fabricate_send(self, pid, system_id, picks, tiers, units):
        """Create or update the page's recipes in Fabricate. picks: {row key: item uuid or "create"};
        tiers: {check name: tier id or ""}."""
        camp, _, found = self._recipe_page(pid)
        state = recipes.load_state(camp)

        def chosen(kind, name):
            p = picks.get(recipes.pick_key(kind, name))
            if not p:
                raise campaign.CampaignError(f"Pick an item for {name}, or create one.")
            return None if p == "create" else p

        payload, items, tools, skipped = [], {}, {}, []
        for r in found:
            needs, coins, missing = recipes.split_coins(r["needs"], units)
            makes, make_coins, _ = recipes.split_coins(r["makes"], units)
            if not r["makes"]:
                skipped.append({"name": r["name"], "error": "It has no Makes line."})
                continue
            if not needs and not coins:
                why = (f"Its only cost is {', '.join(missing)}, and Fabricate has no currency unit for that yet."
                       if missing else "It has no Needs line.")
                skipped.append({"name": r["name"], "error": why})
                continue
            for n in makes + needs:
                items.setdefault(n["name"], chosen("item", n["name"]))
            for t in r["tools"]:
                tools.setdefault(t, chosen("tool", t))
            key = recipes.recipe_key(system_id, pid, r["name"])
            payload.append({"key": key, "id": state["recipes"].get(key), "name": r["name"], "description": r["description"],
                            "needs": needs, "coins": coins, "makes": makes, "makeCoins": make_coins, "tools": r["tools"],
                            "tier": (tiers.get(r["check"]) or None) if r["check"] else None})
        if not payload:
            return {"created": 0, "updated": 0, "failed": skipped}
        res = foundry.request("fabricate_apply", {"system": system_id, "items": items, "tools": tools, "recipes": payload}, timeout=600)

        mine = state["picks"].setdefault(system_id, {})
        for kind, done in (("item", res["items"]), ("tool", res["tools"])):
            for name, uuid in done.items():
                mine[recipes.pick_key(kind, name)] = uuid
        for r in res["recipes"]:
            if r.get("id"):
                state["recipes"][r["key"]] = r["id"]
        recipes.save_state(camp, state)
        names = {p["key"]: p["name"] for p in payload}
        return {"created": sum(r["action"] == "created" for r in res["recipes"]),
                "updated": sum(r["action"] == "updated" for r in res["recipes"]),
                "failed": [{"name": names[r["key"]], "error": r.get("error") or ""} for r in res["recipes"] if r["action"] == "failed"]
                + skipped}

    # ---- music downloader ------------------------------------------------------------------------

    def music_info(self):
        return music.info()

    def music_set_folder(self, path):
        settings.save({"music_dir": str(path or "").strip()})
        return music.info()

    def music_download(self, text, playlist=False):
        """Download the pasted links as mp3s into the music folder. Returns a task id."""
        links = music.clean_links(text)
        if not links:
            raise ValueError("Paste at least one link (starting with https://).")
        title = f"Downloading {len(links)} song{'s' if len(links) != 1 else ''}"
        return Task.spawn(title, music.download, links, music.folder(), bool(playlist)).id

    def music_install_ytdlp(self):
        return Task.spawn("Installing yt-dlp", music.install_ytdlp).id

    def music_open_folder(self):
        d = Path(music.folder()).expanduser()
        d.mkdir(parents=True, exist_ok=True)
        open_in_explorer(d)
        return True
