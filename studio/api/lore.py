"""Lore pages, search, tags, the graph, maps and pins, header images, and the player lore book."""
import time
from pathlib import Path

from .. import banners, campaign, playersite, maps, recipes, vault
from ..util import Task, open_in_explorer


class LoreApi:
    # ---- lore ------------------------------------------------------------------------------------

    def lore_tree(self):
        return self._camp().tree()

    def lore_page(self, pid):
        return self._camp().read_page(pid)

    def recipe_form(self, body):
        return recipes.parse_page(body)

    def recipe_markdown(self, page):
        return recipes.dump(page)

    def recipe_names(self):
        return recipes.names_in(self._camp())

    def save_export_image(self, name, data_url):
        """Save a picture the app drew (the graph, say) as a PNG in the campaign's exports folder. Returns its path."""
        import base64, re, time
        m = re.match(r"^data:image/png;base64,(.+)$", data_url or "", re.S)
        if not m:
            raise ValueError("That isn't a PNG image.")
        c = self._camp()
        folder = c.root / "exports"
        folder.mkdir(exist_ok=True)
        stem = re.sub(r"[^\w\- ]+", "", name or "image").strip() or "image"
        f = folder / f"{stem} {time.strftime('%Y-%m-%d %H%M%S')}.png"
        f.write_bytes(base64.b64decode(m.group(1)))
        return str(f)

    def save_export_text(self, name, text, ext="txt"):
        """Save text the app made (a transcript to share, say) in the campaign's exports folder. Returns its path."""
        import re
        ext = "md" if ext == "md" else "txt"
        folder = self._camp().root / "exports"
        folder.mkdir(exist_ok=True)
        stem = re.sub(r"[^\w\- ]+", "", name or "export").strip() or "export"
        f = folder / f"{stem}.{ext}"
        n = 2
        while f.exists():
            f = folder / f"{stem} ({n}).{ext}"
            n += 1
        f.write_text(text or "", encoding="utf-8")
        return str(f)

    def set_relations(self, pid, rels):
        return self._camp().set_relations(pid, rels)

    def save_page(self, pid, meta, body, expected_mtime=None):
        return self._camp().write_page(pid, meta, body, expected_mtime)

    def new_page(self, parent_id, title):
        return self._camp().create_page(parent_id, title)

    def delete_page(self, pid):
        return self._camp().delete_page(pid)

    def search(self, query):
        return self._camp().search(query)

    def link_names(self):
        return self._camp().link_names()

    def tags(self):
        return self._camp().tags()

    def graph(self):
        return self._camp().graph()

    def page_titles(self):
        return [{"id": p["id"], "title": p["title"], "aliases": p["aliases"]} for p in self._camp().pages()]

    # ---- maps ------------------------------------------------------------------------------------

    def maps(self):
        return maps.list_maps(self._camp())

    def map(self, mid):
        return maps.read(self._camp(), mid)

    def new_map(self, name, image=None, page=None):
        return maps.create(self._camp(), name, image, page)

    def update_map(self, mid, patch):
        return maps.update(self._camp(), mid, patch)

    def delete_map(self, mid):
        return maps.delete(self._camp(), mid)

    def save_pin(self, mid, pin):
        return maps.save_pin(self._camp(), mid, pin)

    def delete_pin(self, mid, pin_id):
        return maps.delete_pin(self._camp(), mid, pin_id)

    def pins_for_page(self, pid):
        return maps.pins_for_page(self._camp(), pid)

    def download_map_image(self, mid):
        return maps.download_image(self._camp(), mid)

    def set_banner(self, pid, image=None, y=None, remove=False):
        return banners.set_banner(self._camp(), pid, image, y, remove)

    def banner_status(self):
        return {"remote": banners.remote_count(self._camp())}

    def download_banners(self):
        camp = self._camp()
        task = Task.spawn("Saving banner images", lambda t: banners.download_all(camp, t.log))
        return task.id

    # ---- player lore book ------------------------------------------------------------------------

    def player_site(self):
        c = self._camp()
        opts = playersite.options(c)
        out = Path(opts["out_dir"] or playersite.default_dir(c)).expanduser()
        built = out / "data.js"
        sessions = c.sessions()
        no_player = [s["number"] for s in sessions if not c.player_recap(s["id"]).strip() and c.read_session(s["id"])["recap"].strip()]
        inside = c.root in out.resolve().parents
        return {"options": opts, "path": str(out), "default": str(playersite.default_dir(c)),
                "built": time.strftime("%Y-%m-%d %H:%M", time.localtime(built.stat().st_mtime)) if built.exists() else "",
                "preview": f"/c/{out.resolve().relative_to(c.root).as_posix()}/index.html" if inside and built.exists() else "",
                "gm_pages": sum(1 for p in c.pages() if p["visibility"] == "gm"),
                "sessions_without_player_recap": no_player}

    def player_site_save(self, opts):
        c = self._camp()
        clean = {k: v for k, v in (opts or {}).items() if k in playersite.DEFAULTS}
        c.save_info({"player_site": {**playersite.options(c), **clean}})
        return self.player_site()

    def player_site_build(self):
        c = self._camp()
        task = Task.spawn("Building the player lore book", lambda t: playersite.build(c, log=t.log))
        task.kind = "site"
        return task.id

    def player_site_open(self):
        info = self.player_site()
        open_in_explorer(info["path"])
        return True

    # ---- live mode: NPC cards and random tables ---------------------------------------------

    def npc_cards(self, ids):
        """Cards for live mode. A player page's card is the GM vault's NPC entry about it, so nothing secret sits on the page."""
        c = self._camp()
        about = {e["about"]: e for e in vault.entries(c) if e["kind"] == "npc" and e["about"]}
        out = []
        for pid in ids or []:
            try:
                card = c.npc_card(pid)
            except Exception:
                continue
            if pid in about:
                card.update({k: v for k, v in about[pid]["fields"].items() if v})
            out.append(card)
        return out

    def save_npc_card(self, pid, fields):
        """Saves a card to the GM vault: on the entry itself, or on the entry about this page (made if there isn't one)."""
        c = self._camp()
        e = vault.entry(c, pid) if pid.startswith(vault.ROOT + "/") else next((x for x in vault.for_page(c, pid) if x["kind"] == "npc"), None)
        e = e or {"kind": "npc", "title": c.read_page(pid)["meta"]["title"], "about": pid, "fields": {}}
        if e["kind"] != "npc":
            raise campaign.CampaignError(f"{e['title']} is in the vault as {vault.NAMES[e['kind']].lower()}, so it has no NPC card.")
        vault.save(c, {**e, "fields": {**e["fields"], **{k: v for k, v in (fields or {}).items() if k in c.CARD_FIELDS}}})
        return self.npc_cards([pid])[0]

    def random_tables(self):
        return self._camp().tables()

    # ---- the GM vault ---------------------------------------------------------------------------

    def vault_list(self):
        return vault.entries(self._camp())

    def vault_entry(self, pid):
        return vault.entry(self._camp(), pid)

    def vault_save(self, data):
        return vault.save(self._camp(), data)

    def vault_for(self, pid):
        return vault.for_page(self._camp(), pid)

    def vault_ref(self, sid, pid):
        return vault.ref_block(self._camp(), sid, pid)

    def vault_sell(self, pid, item, sid=None):
        c = self._camp()
        label = vault.session_label(next(s for s in c.sessions() if s["id"] == sid)) if sid else ""
        return vault.sell(c, pid, item, label)

    def vault_put_back(self, pid, sid, item=None):
        c = self._camp()
        return vault.put_back(c, pid, vault.session_label(next(s for s in c.sessions() if s["id"] == sid)), item)

    def vault_uses(self, pid):
        """The sessions whose plans point at this entry: [{id, label}]."""
        return [{"id": s["id"], "label": vault.session_label(s)} for s, _ in vault.uses(self._camp(), pid)]

    def vault_draft(self, kind, title, about=""):
        return vault.draft(self._camp(), kind, title, about)
