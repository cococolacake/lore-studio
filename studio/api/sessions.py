"""Sessions: the list, plans, live mode, recordings, transcripts and the transcription environment."""
import base64
import hashlib
import re
import shutil
import time
from pathlib import Path
from urllib.parse import quote

from .. import campaign, frontmatter, obs, plans, recaps, settings, transcription, vault
from ..banners import IMAGE_TYPES
from ..util import Task, read_json, write_json


class SessionsApi:
    # ---- sessions --------------------------------------------------------------------------------

    def sessions(self, words=False):
        """words=True adds each plan's word count, for the sessions list; it renders every plan, so others skip it."""
        c = self._camp()
        out = c.session_list()
        for s in out if words else []:
            f = c.session_dir(s["id"]) / "plan.md"
            s["words"] = plans.word_count(f.read_text(encoding="utf-8", errors="replace"))["words"] if f.is_file() else 0
        return out

    def session(self, sid):
        return self._camp().read_session(sid)

    def new_session(self, title, number=None):
        return self._camp().create_session(title, number)

    def update_session(self, sid, patch):
        return self._camp().update_session(sid, patch)

    def save_session_text(self, sid, which, body):
        return self._camp().write_session_text(sid, which, body)

    def attach_session_html(self, sid, path):
        return self._camp().attach_session_html(sid, path)

    def delete_session(self, sid):
        return self._camp().delete_session(sid)

    # ---- session plans ---------------------------------------------------------------------------

    def _plan_html(self, sid, text):
        c = self._camp()
        s = c.read_session(sid)
        return plans.render(vault.expand(c, text, sid), c.name, s.get("number"))

    @staticmethod
    def _in_app(sid, html):
        """Saved notes find their pictures next to plan.html; a frame inside the app needs the full address."""
        return html.replace('<img src="images/', f'<img src="/c/sessions/{quote(sid)}/images/')

    def _write_plan_html(self, sid, text):
        """plan.md text -> plan.html. Save and the stale check below both build the notes here."""
        d = self._camp().session_dir(sid)
        (d / "plan.html").write_text(self._plan_html(sid, text), encoding="utf-8")

    def _refresh_plan_html(self, sid):
        """Rebuild plan.html if plan.md changed outside the app (another editor, a copied-in file).
        Only plan.md counts as the plan; other .md files in the folder are ignored. True if it rebuilt."""
        d = self._camp().session_dir(sid)
        md, html = d / "plan.md", d / "plan.html"
        if not md.is_file():
            return False
        if html.is_file() and html.stat().st_mtime >= md.stat().st_mtime:
            return False
        self._write_plan_html(sid, md.read_text(encoding="utf-8"))   # read_text turns CRLF into LF
        return True

    def plan(self, sid):
        c = self._camp()
        self._refresh_plan_html(sid)
        d = c.session_dir(sid)
        f = d / "plan.md"
        raw = f.read_bytes() if f.is_file() else None   # one read, so the text and its version always match
        text = raw.decode("utf-8").replace("\r\n", "\n") if raw is not None else ""
        return {"text": text, "exists": raw is not None, "version": _version(raw), "words": plans.word_count(text),
                "has_html": (d / "plan.html").exists(), "scenes": plans.scene_titles(text) if raw is not None else [],
                "can_copy_layout": raw is None and self._previous_plan(sid) is not None}

    def preview_plan(self, sid, text):
        return self._in_app(sid, self._plan_html(sid, text))

    def add_plan_image(self, sid, data_url):
        """Save a picture dropped into the plan in the session's images folder. Returns the path to write in the plan."""
        m = re.match(r"data:image/([\w+.-]+);base64,(.*)$", data_url or "", re.S)
        ext = "." + {"jpeg": "jpg"}.get(m.group(1), m.group(1)) if m else ""
        if ext not in IMAGE_TYPES:
            raise campaign.CampaignError("Pick a PNG, JPG, WebP, AVIF or GIF image.")
        data = base64.b64decode(m.group(2))
        folder = self._camp().session_dir(sid) / "images"
        folder.mkdir(exist_ok=True)
        name = hashlib.sha1(data).hexdigest()[:12] + ext
        (folder / name).write_bytes(data)
        return f"images/{name}"

    def add_lore_image(self, data_url):
        """Save a picture dropped into a lore page in the campaign's images folder. Returns the address to write in the page."""
        m = re.match(r"data:image/([\w+.-]+);base64,(.*)$", data_url or "", re.S)
        ext = "." + {"jpeg": "jpg"}.get(m.group(1), m.group(1)) if m else ""
        if ext not in IMAGE_TYPES:
            raise campaign.CampaignError("Pick a PNG, JPG, WebP, AVIF or GIF image.")
        data = base64.b64decode(m.group(2))
        folder = self._camp().root / "images"
        folder.mkdir(exist_ok=True)
        name = hashlib.sha1(data).hexdigest()[:12] + ext
        (folder / name).write_bytes(data)
        return f"/c/images/{name}"

    def _previous_plan(self, sid):
        """The text of the latest earlier session's plan, or None."""
        c = self._camp()
        ids = [x["id"] for x in c.sessions()]
        for other in reversed(ids[:ids.index(sid)] if sid in ids else []):
            f = c.session_dir(other) / "plan.md"
            if f.is_file():
                return f.read_text(encoding="utf-8")
        return None

    def plan_words(self, text):
        return plans.word_count(text)

    def save_plan(self, sid, text, base=None):
        """base is the version the editor loaded. If plan.md has changed since (another editor, the Claude app),
        nothing is overwritten: the editor's text is kept in plan.unsaved.md and the reply says conflict."""
        c = self._camp()
        d = c.session_dir(sid)
        f = d / "plan.md"
        text = (text or "").replace("\r\n", "\n")
        raw = f.read_bytes() if f.is_file() else None
        # a disk copy that already holds this text isn't a conflict (a second Save sent before the first returned)
        if base is not None and _version(raw) != base and (raw or b"").decode("utf-8").replace("\r\n", "\n") != text:
            (d / "plan.unsaved.md").write_text(text, encoding="utf-8", newline="\n")
            return {**self.plan(sid), "conflict": True}
        crlf = raw is not None and b"\r\n" in raw
        f.write_text(text, encoding="utf-8", newline="\r\n" if crlf else "\n")   # keep the file's line endings so diffs stay small
        self._write_plan_html(sid, text)
        meta, _ = frontmatter.parse(text)
        if meta.get("title") and meta["title"] != c.read_session(sid)["title"]:
            c.update_session(sid, {"title": meta["title"]})
        return self.plan(sid)

    def start_plan(self, sid, starter="classic"):
        """A starter plan for a session: from its HTML notes if it has some, else the starter asked for
        (classic, blank, or layout: the last session's scenes and blocks, emptied)."""
        c = self._camp()
        d = c.session_dir(sid)
        s = c.read_session(sid)
        if (d / "plan.md").exists():
            return self.plan(sid)
        if (d / "plan.html").exists():
            html = (d / "plan.html").read_text(encoding="utf-8", errors="replace")
            try:
                _, text = plans.html_to_plan(html)
                (d / "plan.original.html").write_text(html, encoding="utf-8")
                (d / "plan.md").write_text(text, encoding="utf-8")
                return self.plan(sid)
            except ValueError:
                pass
        last = self._previous_plan(sid) if starter == "layout" else None
        if last:
            text = plans.layout_of(last, s["title"])
        elif starter == "blank":
            text = plans.BLANK.format(title=s["title"], campaign=c.name)
        else:
            recap = self._previous_recap(sid)
            text = plans.TEMPLATE.format(title=s["title"], campaign=c.name, previously=plans.PREVIOUSLY.format(recap=recap) if recap else "")
        (d / "plan.md").write_text(text, encoding="utf-8")
        return self.plan(sid)

    def _previous_recap(self, sid):
        c = self._camp()
        prev = [x for x in c.sessions() if isinstance(x["number"], int) and x["status"] == "recapped"]
        me = next((x for x in c.sessions() if x["id"] == sid), None)
        if me and isinstance(me["number"], int):
            prev = [x for x in prev if x["number"] < me["number"]]
        if not prev:
            return ""
        last = prev[-1]
        text = c.player_recap(last["id"]) or c.read_session(last["id"])["recap"]
        text = recaps.strip_gm(text)
        text = re.sub(r"\{t:[0-9:]+\}", "", text)
        paras = [p.strip() for p in text.split("\n\n") if p.strip() and not p.strip().startswith((":::", "#"))]
        return " ".join(paras[:2])[:900]

    def previously(self, sid):
        return self._previous_recap(sid)

    def carry_over(self, sid, scene_ids, title=""):
        """Make the next session from the scenes of this one that the party didn't reach."""
        c = self._camp()
        src = c.session_dir(sid) / "plan.md"
        if not src.exists():
            raise campaign.CampaignError("This session has no plan to carry over from.")
        s = c.read_session(sid)
        new_title = title or s["title"]
        new_sid = c.create_session(new_title, (s["number"] + 1) if isinstance(s["number"], int) else None)
        text = plans.carry_over(src.read_text(encoding="utf-8"), set(scene_ids), new_title)
        for name in set(re.findall(r"\]\(images/([^)\s/]+)\)", text)):          # the scenes' pictures come along
            pic = src.parent / "images" / name
            if pic.is_file():
                (c.session_dir(new_sid) / "images").mkdir(exist_ok=True)
                shutil.copy2(pic, c.session_dir(new_sid) / "images" / name)
        self.save_plan(new_sid, text)
        return new_sid

    # ---- live mode -------------------------------------------------------------------------------

    def live_session(self):
        """Which session Live mode opens: one being recorded, else the next planned one with a plan, else the latest."""
        c = self._camp()
        ss = c.sessions()
        for x in ss:
            if c.read_recording(x["id"]).get("live"):
                return x["id"]
        planned = [x for x in ss if x["status"] == "planned" and (x["has_plan"])]
        if planned:
            return planned[-1]["id"]
        return ss[-1]["id"] if ss else None

    def live_state(self, sid):
        c = self._camp()
        d = c.session_dir(sid)
        text = (d / "plan.md").read_text(encoding="utf-8") if (d / "plan.md").exists() else ""
        live = c.read_live(sid)
        titles = plans.scene_titles(text) if text else []
        scenes = [x for x in titles if not x["always"]]
        if scenes and live.get("current") not in {x["id"] for x in scenes}:
            live["current"] = next((x["id"] for x in scenes if not x["glance"]), scenes[0]["id"])
            c.write_live(sid, live)
        rec = c.read_recording(sid)
        return {"session": c.read_session(sid), "scenes": scenes, "live": live, "recording": bool(rec.get("live")),
                "has_plan": bool(text), "has_html": (d / "plan.html").exists(), "always": len(titles) > len(scenes)}

    def live_scene(self, sid, scene_id):
        c = self._camp()
        f = c.session_dir(sid) / "plan.md"
        return self._in_app(sid, plans.render_scene(vault.expand(c, f.read_text(encoding="utf-8"), sid) if f.exists() else "", scene_id))

    def live_update(self, sid, patch):
        """patch: {"current": id, "finished": {scene: bool}, "ticks": {scene: [i...]}, "ticked_text": {...}} merged into live.json.
        Opening a scene only records that you looked at it; a scene counts as played when you mark it finished.
        Finished scenes are kept in the order they were played, which is the order recaps tell them in."""
        c = self._camp()
        live = c.read_live(sid)
        if "finished" in patch:
            fin = list(live.get("finished") or [])
            for scene, on in (patch["finished"] or {}).items():
                if on and scene not in fin:
                    fin.append(scene)
                elif not on and scene in fin:
                    fin.remove(scene)
            text = (c.session_dir(sid) / "plan.md").read_text(encoding="utf-8") if (c.session_dir(sid) / "plan.md").exists() else ""
            titles = {x["id"]: x["title"] for x in plans.scene_titles(text)}
            live["finished"] = [x for x in fin if x in titles]
            live["finished_titles"] = [titles[x] for x in live["finished"]]
        if "current" in patch and patch["current"] != live.get("current"):
            visited = live.setdefault("visited", [])
            if patch["current"] not in visited:
                visited.append(patch["current"])
                text = (c.session_dir(sid) / "plan.md").read_text(encoding="utf-8") if (c.session_dir(sid) / "plan.md").exists() else ""
                title = next((x["title"] for x in plans.scene_titles(text) if x["id"] == patch["current"]), patch["current"])
                live.setdefault("visited_titles", []).append(title)
            live["current"] = patch["current"]
        for k in ("ticks", "ticked_text"):
            if k in patch:
                live.setdefault(k, {}).update(patch[k])
        if "pinned" in patch:                       # NPC cards you pinned in live mode
            live["pinned"] = [str(x) for x in patch["pinned"] or []][:30]
        if "rolls" in patch:                        # the latest random-table rolls, newest first
            live["rolls"] = list(patch["rolls"] or [])[:20]
        return c.write_live(sid, live)

    def live_note(self, sid, text, scene_title=""):
        c = self._camp()
        live = c.read_live(sid)
        note = {"time": time.strftime("%H:%M"), "text": (text or "").strip(), "scene_title": scene_title}
        if c.read_recording(sid).get("live"):
            try:
                secs = obs.status()["seconds"]
                note["rec"] = f"{secs // 3600:02d}:{secs % 3600 // 60:02d}:{secs % 60:02d}"
            except Exception:
                pass
        if note["text"]:
            live.setdefault("notes", []).append(note)
            c.write_live(sid, live)
        return live

    def delete_live_note(self, sid, index):
        c = self._camp()
        live = c.read_live(sid)
        notes = live.get("notes") or []
        if 0 <= int(index) < len(notes):
            notes.pop(int(index))
        return c.write_live(sid, live)

    def suggest_scene(self, sid, idea=""):
        return recaps.suggest_scene(self._camp(), sid, idea)

    # ---- sessions: recording, transcript ---------------------------------------------------------

    def session_full(self, sid):
        c = self._camp()
        self._refresh_plan_html(sid)
        s = c.read_session(sid)
        tr = c.read_transcript(sid)
        s["recording"] = c.read_recording(sid)
        s["transcript"] = None if not tr else {
            "segments": tr.get("segments") or [], "speakers": tr.get("speakers") or {}, "duration": tr.get("duration"),
            "model": tr.get("model"), "created": tr.get("created"),
            "labels": sorted({seg["speaker"] for seg in tr.get("segments") or []})}
        s["draft"] = c.read_draft(sid)
        s["player_recap"] = c.player_recap(sid)
        s["jobs"] = [j for j in self.state()["tasks"] if j.get("session") == sid]
        s["discord_posts"] = (read_json(c.session_dir(sid) / "session.json", {}) or {}).get("discord_posts", [])
        return s

    def set_recording(self, sid, path):
        c = self._camp()
        p = Path(path).expanduser()
        if p.is_dir() or (p.is_file() and p.suffix.lower() == ".zip"):
            return self._set_person_files(c, sid, p)
        if not p.is_file():
            raise campaign.CampaignError("That file doesn't exist.")
        rec = {"path": str(p)}
        st = transcription.status()
        if st["installed"]:
            info = transcription.probe(p)
            rec["streams"] = info["audio"]
            rec["duration"] = info.get("duration")
            rec["tracks"] = default_tracks(len(info["audio"]), c)
        return c.write_recording(sid, rec)

    def _set_person_files(self, c, sid, p):
        """One audio file per person (a Craig download, as a folder or a .zip)."""
        try:
            files = transcription.gather_person_files(p, c.session_dir(sid) / "voices")
        except ValueError as e:
            raise campaign.CampaignError(str(e))
        rec = {"path": str(p), "per_person": True, "streams": [], "duration": None, "live": False,
               "tracks": transcription.person_tracks(files, c), "unpacked": p.suffix.lower() == ".zip"}
        d = c.session_dir(sid)
        write_json(d / "recording.json", rec)
        return rec

    def set_tracks(self, sid, tracks, diarize_mix=False):
        c = self._camp()
        if c.read_recording(sid).get("per_person"):
            transcription.remember_person_names(c, tracks)
        return c.write_recording(sid, {"tracks": tracks, "diarize_mix": bool(diarize_mix)})

    def transcribe(self, sid):
        return transcription.QUEUE.add(self._camp(), sid)

    def save_speakers(self, sid, mapping):
        self._camp().save_speakers(sid, mapping)
        return self.session_full(sid)

    def transcript_export(self, sid, timestamps=True, fmt="txt"):
        return self._camp().transcript_export(sid, bool(timestamps), fmt)

    def spotlight(self, sid):
        return self._camp().spotlight(sid)

    def thread_nudges(self, sid, plan_text=None):
        c = self._camp()
        if plan_text is None:
            f = c.session_dir(sid) / "plan.md"
            plan_text = f.read_text(encoding="utf-8") if f.exists() else ""
        return c.thread_nudges(plan_text)

    def campaign_stats(self):
        return self._camp().campaign_stats()

    def spotlight_all(self):
        return self._camp().spotlight_all()

    def suggest_name_fixes(self, sid):
        return self._camp().suggest_name_fixes(sid)

    def fix_names(self, sid, pairs, transcript=True, remember=True, ignore=None):
        counts = self._camp().fix_names(sid, pairs, bool(transcript), bool(remember), ignore or [])
        return {"counts": counts, "session": self.session_full(sid)}

    def spellings(self):
        return self._camp().spellings()

    def not_names(self):
        return self._camp().not_names()

    def save_not_names(self, words):
        c = self._camp()
        c.save_info({"not_names": [w.strip() for w in words or [] if w and w.strip()]})
        return c.not_names()

    def save_spellings(self, mapping):
        c = self._camp()
        c.save_info({"spellings": {k: v for k, v in (mapping or {}).items() if k and v and k != v}})
        return c.spellings()

    # ---- transcription environment ---------------------------------------------------------------

    def transcription_status(self):
        return transcription.status()

    def install_transcription(self, diarization=False):
        return Task.spawn("Installing transcription", transcription.install, bool(diarization)).id


def default_tracks(n_streams, camp=None):
    """Which audio tracks to transcribe, from Settings → OBS (track numbers are 1-based, like in OBS).
    The players' track expects as many voices as there are characters in the party list."""
    s = settings.load()
    party = len([p for p in (camp.info.get("party") or []) if p.get("character") or p.get("player")]) if camp else 0
    gm, players = int(s.get("obs_gm_track") or 0), int(s.get("obs_players_track") or 0)
    tracks = []
    if gm and gm <= n_streams:
        tracks.append({"stream": gm - 1, "speaker": "GM", "diarize": False})
    if players and players <= n_streams:
        tracks.append({"stream": players - 1, "speaker": "Players", "diarize": bool(s.get("diarize_players")), "voices": party or None})
    return tracks


def _version(raw):
    """A fingerprint of plan.md's bytes (None when there's no file), so a save can tell whether something else changed it."""
    return hashlib.sha1(raw).hexdigest() if raw is not None else ""
