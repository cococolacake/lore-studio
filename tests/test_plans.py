"""Session plans: rendering, numbering, carry-over, importing HTML notes."""
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from studio import plans  # noqa: E402

PLAN = '''---
title: The Drowned Chapel
eyebrow: The Sunken Crown · Harbour Arc
lede: The tide goes out, and the chapel comes back up.
first_scene: 6
---

## Session at a glance {glance}
- Mira at night | 10 min
- branch: The backward path | 10 min
- free: Free time | flex

:::cast
**The Lantern Watch** Mira (scout), Bram.
:::

## Mira Returns
:::read
The frogs have stopped.
Mira: "Don't wake the others."
~ Constitution save, DC 13.
:::

- **Why they're here.**
  > I read Mira's memory of you.
  >> We see it.
- Plain bullet

:::note
**Secret: the fox.** It has seven tails.
:::

## The Backward Path {.branch tag="Branch" #s7}
:::divine Read aloud · Metanoea
Metanoea: "Peace, child."
:::

## The Sanctuary
:::pc Scarlett
~ Theme: worth
:::lines gold
What do you hold onto?
:::
:::

:::act The Archive | Keeper Anvaya
- Old maps.
:::

| Item | Price |
|---|---|
| Seed | 50 gp |
'''


def test_render_structure():
    html = plans.render(PLAN, "The Sunken Crown", 23)
    assert "<h1>Session 23: The Drowned Chapel</h1>" in html
    nav = re.findall(r'<a href="#([^"]+)">([^<]+)</a>', re.search(r"<nav[^>]*>(.*?)</nav>", html).group(1))
    assert nav == [("glance", "At a glance"), ("s6", "6. Mira Returns"), ("s7", "7. Backward Path"), ("s8", "8. Sanctuary")]
    assert html.count('<ol class="flow">') == 1 and 'class="br"' in html and 'class="fr"' in html
    assert '<span class="sp">Mira</span><span class="say">' in html and '<p class="kv">Constitution save, DC 13.</p>' in html
    assert '<div class="lines"><p>I read Mira' in html and '<div class="lines gold"><p>We see it.' in html
    assert 'class="read gold alt" data-label="Read aloud · Metanoea"' in html
    assert '<div class="pc"><h3>Scarlett</h3><p class="kv">Theme: worth</p>' in html
    assert '<details class="act"><summary><span class="nm">The Archive</span>' in html
    assert "<table>" in html and '<div class="note">' in html and '<div class="cast"><div><b>The Lantern Watch</b>' in html


def test_html_round_trip_is_stable():
    html = plans.render(PLAN, "The Sunken Crown", 23)
    number, md = plans.html_to_plan(html)
    assert number == 23
    again = plans.render(md, "The Sunken Crown", 23)
    strip = lambda h: re.sub(r"\s+", " ", re.sub(r"<style>.*?</style>", "", h, flags=re.S))
    assert strip(again) == strip(html)


def test_carry_over_keeps_numbers():
    text = plans.carry_over(PLAN, {"s7", "s8"}, "Leaving the Grove")
    titles = plans.scene_titles(text)
    assert [t["title"] for t in titles] == ["The Backward Path", "The Sanctuary"]
    assert 'href="#s8">8. Sanctuary' in plans.render(text)


def test_template_renders():
    html = plans.render(plans.TEMPLATE.format(title="New", campaign="C", previously=plans.PREVIOUSLY.format(recap="They met.")), "C", 24)
    assert "Session 24: New" in html and "They met." in html


def test_escaping():
    html = plans.render("---\ntitle: <script>x</script>\n---\n## A <b>\n:::read\nMal: \"<img src=x onerror=alert(1)>\"\n:::\n")
    assert "<script>x" not in html and "<img src=x" not in html


def test_live_mode_state_and_notes(tmp_path, monkeypatch):
    monkeypatch.setenv("LORE_STUDIO_HOME", str(tmp_path / "home"))
    from studio import api as api_mod, campaign
    camp = campaign.create(tmp_path / "Camp", "Demo")
    a = api_mod.Api()
    a._campaign = camp
    sid = camp.create_session("The Sunken Crown", 3)
    a.save_plan(sid, PLAN)
    st = a.live_state(sid)
    assert st["live"]["current"] == "s6"              # first real scene, saved
    a.live_note(sid, "The rogue pocketed the key", "Mira Returns")
    assert a.live_state(sid)["live"]["current"] == "s6"
    a.live_update(sid, {"current": "s7", "ticks": {"s6": [0]}, "ticked_text": {"s6": ["Why they're here."]}})
    text = camp.live_notes_text(sid)
    assert "Scenes the GM opened during play, in order: The Backward Path" in text and "Why they're here." in text and "pocketed the key" in text
    # opening a scene doesn't finish it; you do, and you can take it back
    assert a.live_state(sid)["live"].get("finished", []) == []
    a.live_update(sid, {"finished": {"s7": True, "s6": True}})
    a.live_update(sid, {"finished": {"s7": False}})
    live = a.live_update(sid, {"finished": {"s6": True}})
    assert live["finished"] == ["s6"] and live["finished_titles"] == ["Mira Returns"]
    text = camp.live_notes_text(sid)
    assert "Scenes the GM marked as played, in the order they were played: Mira Returns" in text and "opened but didn't mark as played" in text and "The Backward Path" in text
    html = a.live_scene(sid, "s6")
    assert "Mira Returns" in html and "<nav" not in html


def test_stat_blocks_render_and_survive_conversion():
    md = """---
title: The Cellar
---

## The Fight

:::stat Goblin Boss | Small humanoid · AC 17 · HP 21 · Speed 30 ft
**Multiattack.** Two scimitar attacks.

**Redirect Attack.** When hit, it swaps places with a goblin within 5 ft.
:::
"""
    html = plans.render(md, "The Sunken Crown", 3)
    assert '<div class="stat"><span class="nm">Goblin Boss</span><span class=ln>Small humanoid · AC 17 · HP 21 · Speed 30 ft</span>' in html
    _, back = plans.html_to_plan(html)
    assert ":::stat Goblin Boss | Small humanoid · AC 17 · HP 21 · Speed 30 ft" in back and "**Redirect Attack.**" in back


def _plan_api(tmp_path, monkeypatch):
    monkeypatch.setenv("LORE_STUDIO_HOME", str(tmp_path / "home"))
    from studio import api as api_mod, campaign
    camp = campaign.create(tmp_path / "Camp", "Demo")
    a = api_mod.Api()
    a._campaign = camp
    sid = camp.create_session("The Sunken Crown", 3)
    return a, camp, sid


def _age(f, seconds):
    import os
    t = f.stat().st_mtime - seconds
    os.utime(f, (t, t))


def test_plan_html_rebuilds_when_plan_md_changes_outside(tmp_path, monkeypatch):
    a, camp, sid = _plan_api(tmp_path, monkeypatch)
    d = camp.session_dir(sid)
    a.save_plan(sid, PLAN)
    saved = (d / "plan.html").read_text(encoding="utf-8")
    # plan.html is up to date: opening the plan leaves it alone
    _age(d / "plan.md", 5)
    before = (d / "plan.html").stat().st_mtime
    a.plan(sid)
    a.session_full(sid)
    assert (d / "plan.html").stat().st_mtime == before
    # another editor rewrites plan.md (Windows line endings); the old html is older than it
    edited = PLAN.replace("## The Sanctuary", "## The Flooded Sanctuary").replace("\n", "\r\n")
    (d / "plan.md").write_bytes(edited.encode("utf-8"))
    _age(d / "plan.html", 60)
    (d / "plan.backup-2026-11-25.md").write_text("## Not The Plan\n", encoding="utf-8")
    a.plan(sid)
    html = (d / "plan.html").read_text(encoding="utf-8")
    assert "The Flooded Sanctuary" in html and "Not The Plan" not in html
    # the same output Save would have produced from that text
    assert html == a._plan_html(sid, edited.replace("\r\n", "\n"))
    assert html != saved


def test_plan_html_built_when_missing(tmp_path, monkeypatch):
    a, camp, sid = _plan_api(tmp_path, monkeypatch)
    d = camp.session_dir(sid)
    (d / "plan.md").write_text(PLAN, encoding="utf-8")
    assert not (d / "plan.html").exists()
    s = a.session_full(sid)
    assert (d / "plan.html").exists() and s["html_url"].endswith("/plan.html")
    assert a._refresh_plan_html(sid) is False        # no rebuild the second time


def test_served_plan_html_is_refreshed(tmp_path, monkeypatch):
    import threading
    import urllib.request
    from studio import devserver
    a, camp, sid = _plan_api(tmp_path, monkeypatch)
    d = camp.session_dir(sid)
    a.save_plan(sid, PLAN)
    (d / "plan.md").write_text(PLAN.replace("Mira Returns", "Mira Comes Home"), encoding="utf-8")
    _age(d / "plan.html", 60)
    from http.server import ThreadingHTTPServer
    srv = ThreadingHTTPServer(("127.0.0.1", 0), devserver.make_handler(a))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        port = srv.server_address[1]
        body = urllib.request.urlopen(f"http://127.0.0.1:{port}/c/sessions/{sid}/plan.html?t=1").read().decode()
        assert "Mira Comes Home" in body
    finally:
        srv.shutdown()


def test_notes_follow_the_app_theme_only_inside_the_app():
    # the in-app frames get data-notes (web/js/notestheme.js); this block maps the notes' colours to the app's tokens
    assert "html[data-notes][data-theme]{--fg:var(--text)" in plans.css()
    page = plans.render(PLAN, "The Sunken Crown", 6)
    html_tag = re.search(r"<html[^>]*>", page).group(0)
    assert "data-notes" not in html_tag   # saved and printed notes keep their own look
    scene = plans.render_scene(PLAN, plans.parse(PLAN)[1][1]["id"])
    assert "data-notes" not in re.search(r"<html[^>]*>", scene).group(0)


def test_live_scene_fills_its_frame():
    # a CSS theme can paint the scene as a card; any body padding below it shows the frame behind as a separate strip
    scene = plans.render_scene(PLAN, plans.parse(PLAN)[1][1]["id"])
    assert "body{padding:0;" in scene
    assert re.search(r"section\.scene\{[^}]*min-height:100vh", scene)


def test_live_mode_shows_every_always_up_scene():
    plan = "## Tracker {always}\nInitiative order.\n\n## Rumours {always}\nThe mill is haunted.\n\n## Opening\nThe inn.\n"
    column = plans.render_scene(plan, "always")
    assert "Initiative order." in column and "The mill is haunted." in column and "The inn." not in column
    assert "section.scene:last-child{flex:1}" in column                                # stacked: only the last one stretches to the bottom
    one = plans.render_scene(plan, "s1")
    assert one.count("<section") == 1 and "last-child{flex:1}" not in one


def test_saved_notes_use_the_default_accent():
    page = plans.render(PLAN, "The Sunken Crown", 6)
    assert "--accent:#9381FF" in page   # the same colour saved notes have always had


def test_save_never_overwrites_outside_edits(tmp_path, monkeypatch):
    a, camp, sid = _plan_api(tmp_path, monkeypatch)
    d = camp.session_dir(sid)
    opened = a.save_plan(sid, PLAN)
    outside = PLAN.replace("Mira Returns", "Mira Comes Home")
    (d / "plan.md").write_text(outside, encoding="utf-8", newline="\n")
    stale = PLAN.replace("Plain bullet", "Plain bullet, edited in the app")
    r = a.save_plan(sid, stale, opened["version"])
    assert r["conflict"] and r["text"] == outside
    assert (d / "plan.md").read_text(encoding="utf-8") == outside
    assert "Mira Returns" not in (d / "plan.html").read_text(encoding="utf-8")
    assert (d / "plan.unsaved.md").read_text(encoding="utf-8") == stale
    # saving on top of the version on disk works, and so does overwriting on purpose
    assert "conflict" not in a.save_plan(sid, outside + "\nMore.\n", r["version"])
    assert "conflict" not in a.save_plan(sid, stale)
    assert (d / "plan.md").read_text(encoding="utf-8") == stale


def test_save_keeps_line_endings(tmp_path, monkeypatch):
    a, camp, sid = _plan_api(tmp_path, monkeypatch)
    f = camp.session_dir(sid) / "plan.md"
    f.write_bytes(PLAN.encode("utf-8"))
    a.save_plan(sid, PLAN + "\nMore.\n", a.plan(sid)["version"])
    assert b"\r\n" not in f.read_bytes()
    f.write_bytes(PLAN.replace("\n", "\r\n").encode("utf-8"))
    a.save_plan(sid, PLAN + "\nMore.\n", a.plan(sid)["version"])
    assert f.read_bytes().count(b"\n") == f.read_bytes().count(b"\r\n")


def test_saving_the_same_edits_twice_is_not_a_conflict(tmp_path, monkeypatch):
    a, camp, sid = _plan_api(tmp_path, monkeypatch)
    opened = a.save_plan(sid, PLAN)
    edited = PLAN + "\nMore.\n"
    a.save_plan(sid, edited, opened["version"])
    assert "conflict" not in a.save_plan(sid, edited, opened["version"])   # Ctrl+S twice before the first came back



def test_word_count():
    text = '''---
title: The Better Job
lede: Not counted, it is frontmatter.
---

## The Bridge {.branch tag="Branch"}
:::read
The rain has stopped.
John Doe: "Pay the toll."
:::

- **Jane Roe** wants the key.
'''
    # "The Bridge" + read aloud (4 + 3; the speaker name isn't spoken) + "John Doe" + "Jane Roe wants the key."
    assert plans.word_count(text) == {"words": 2 + 4 + 2 + 3 + 5, "read_aloud": 7}
    assert plans.word_count("") == {"words": 0, "read_aloud": 0}


def test_sessions_list_and_plan_have_word_counts(tmp_path, monkeypatch):
    a, camp, sid = _plan_api(tmp_path, monkeypatch)
    assert a.sessions(True)[0]["words"] == 0 and "words" not in a.sessions()[0]
    a.save_plan(sid, "## The Bridge\nJohn Doe waits.\n")
    assert a.sessions(True)[0]["words"] == 5 and a.plan(sid)["words"] == {"words": 5, "read_aloud": 0}
    (camp.session_dir(sid) / "plan.md").write_bytes("## Caf\xe9\n".encode("cp1252"))   # saved by another editor, not UTF-8
    assert a.sessions(True)[0]["words"] == 1


BLOCKY = """---
title: Market Day
---

## Always up {always}
:::note
The party owes Jane Roe 50 gp.
:::

## The Market
:::columns
:::col Stalls
:::read
Canvas snaps in the wind.
:::
:::
:::col
![The square](images/square.png)

- **Haggle.** DC 12.
:::
:::

## The Docks
A quiet pier.
"""


def test_columns_pictures_and_the_always_up_scene():
    html = plans.render(BLOCKY)
    assert html.count('<div class="col">') == 2 and "<h3 class=col-title>Stalls</h3>" in html
    assert '<div class="col"><h3 class=col-title>Stalls</h3><div class="read">' in html      # blocks render inside a column
    assert '<figure class="img"><img src="images/square.png" alt="The square">' in html
    assert "<img" not in plans.render("## A\n![x](javascript:alert(1))\n")              # only pictures from the campaign or the web
    titles = plans.scene_titles(BLOCKY)
    assert [(t["id"], t["always"]) for t in titles] == [("always", True), ("s1", False), ("s2", False)]   # not numbered
    assert "{always}" in plans.carry_over(BLOCKY, {"always", "s2"})


def test_layout_of_keeps_the_shape_and_drops_the_words():
    text = plans.layout_of(BLOCKY, "Next Week")
    assert "title: Next Week" in text and "Canvas snaps" not in text and "Jane Roe" not in text
    assert "## The Market\n:::columns\n:::col Stalls\n:::read\n:::\n:::\n:::col\n:::\n:::" in text
    assert [t["title"] for t in plans.scene_titles(text)] == ["Always up", "The Market", "The Docks"]


def test_starters_images_and_play_order(tmp_path, monkeypatch):
    monkeypatch.setenv("LORE_STUDIO_HOME", str(tmp_path / "home"))
    from studio import api as api_mod, campaign
    camp = campaign.create(tmp_path / "Camp", "Demo")
    a = api_mod.Api()
    a._campaign = camp
    s1 = camp.create_session("Market Day", 1)
    assert a.plan(s1)["can_copy_layout"] is False
    assert "## Opening" in a.start_plan(s1, "blank")["text"] and "## Fight" not in a.plan(s1)["text"]
    a.save_plan(s1, BLOCKY)
    s2 = camp.create_session("Next Week", 2)
    assert a.plan(s2)["can_copy_layout"] is True
    assert "## The Market\n:::columns" in a.start_plan(s2, "layout")["text"]
    s3 = camp.create_session("Later", 3)
    assert "## Cliffhanger" in a.start_plan(s3)["text"]
    # the always-up scene stays out of the scenes you step through
    st = a.live_state(s1)
    assert [x["id"] for x in st["scenes"]] == ["s1", "s2"] and st["always"] is True
    # scenes are remembered in the order they were played, not the order they were written
    a.live_update(s1, {"finished": {"s2": True}})
    live = a.live_update(s1, {"finished": {"s1": True}})
    assert live["finished"] == ["s2", "s1"] and live["finished_titles"] == ["The Docks", "The Market"]
    path = a.add_plan_image(s1, "data:image/png;base64,iVBORw0KGgo=")
    assert path.startswith("images/") and (camp.session_dir(s1) / path).is_file()
    a.save_plan(s1, f"## A\n![x]({path})\n")
    assert f'/c/sessions/{s1}/{path}' in a.live_scene(s1, "s1") and f'<img src="{path}"' in (camp.session_dir(s1) / "plan.html").read_text(encoding="utf-8")


def test_an_empty_cue_and_a_label_that_repeats_the_title_are_left_out():
    html = plans.render("## Always up {always}\nRope: 1 gp\n\n## Dock\n:::cue\n:::\n\n{encounter: Dock ambush}\n")
    assert 'class="cue"' not in html and html.count(">Always up<") == 1
    assert 'data-fl="encounter" data-name="Dock ambush"' in html


def test_a_timed_line_with_no_time_yet_stays_in_the_list():
    html = plans.render("## Session at a glance {glance}\n- A | 5 min\n- Scene |\n- B | 10 min\n")
    assert "Scene |" not in html
