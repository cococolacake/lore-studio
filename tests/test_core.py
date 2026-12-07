"""Core checks: frontmatter, campaign folders, the lore index and the LegendKeeper importer.
Run with:  python -m pytest -q tests"""
import json
import re
import shutil
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from studio import campaign, frontmatter, legendkeeper  # noqa: E402


def test_frontmatter_round_trip():
    meta = {"title": "John Doe", "tags": ["character", "westmarch"], "aliases": ["Johnny, the Quiet"],
            "order": 3, "visibility": "gm", "banner": "https://example.com/a.jpg"}
    text = frontmatter.dump(meta, "Body with: colons\n")
    back, body = frontmatter.parse(text)
    assert back == meta
    assert body == "Body with: colons\n"


def test_frontmatter_without_header():
    assert frontmatter.parse("just text") == ({}, "just text")


@pytest.fixture
def camp(tmp_path):
    return campaign.create(tmp_path / "Camp", "Test Campaign")


def test_create_and_tree(camp):
    assert camp.name == "Test Campaign"
    r = camp.create_page(None, "Characters")
    assert r["id"] == "Characters"
    kid = camp.create_page("Characters", "John Doe")
    # the plain page became a folder page when it got a subpage
    assert kid["id"] == "Characters/John Doe"
    assert (camp.lore / "Characters" / "index.md").exists()
    tree = camp.tree()
    top = next(n for n in tree["children"] if n["title"] == "Characters")
    assert [c["title"] for c in top["children"]] == ["John Doe"]
    assert camp.children("Characters/index")[0]["id"] == "Characters/John Doe"


def test_write_read_search_and_backlinks(camp):
    camp.create_page(None, "Characters")
    camp.create_page("Characters", "John Doe")
    camp.write_page("Characters/John Doe", {"title": "John Doe", "tags": ["character"]}, "A relaxed leader.")
    camp.create_page(None, "Westmarch")
    camp.write_page("Westmarch", {"title": "Westmarch", "tags": ["location"]}, "John leads here. See [[John Doe]].")
    page = camp.read_page("Characters/John Doe")
    assert page["meta"]["tags"] == ["character"]
    assert [p["id"] for p in page["backlinks"]["pages"]] == ["Westmarch"]
    assert camp.search("#character")[0]["id"] == "Characters/John Doe"
    assert camp.search("relaxed")[0]["title"] == "John Doe"
    assert {"tag": "location", "count": 1} in camp.tags()
    g = camp.graph()
    assert ["Characters/John Doe", "Westmarch"] in g["edges"]


def test_stale_write_is_refused(camp):
    p = camp.read_page("index")
    camp.write_page("index", p["meta"], "first")
    with pytest.raises(campaign.CampaignError):
        camp.write_page("index", p["meta"], "second", expected_mtime=p["mtime"] - 10)


def test_bad_ids_are_refused(camp):
    for bad in ("../campaign", "/etc/passwd", ""):
        with pytest.raises(campaign.CampaignError):
            camp.read_page(bad)
    assert camp.file_for_url("../../etc/passwd") is None


def test_sessions(camp):
    sid = camp.create_session("The Drowned Chapel", 23)
    assert sid == "023-the-drowned-chapel"
    camp.write_session_text(sid, "recap", "They crossed the bridge.")
    s = camp.read_session(sid)
    assert s["status"] == "recapped" and s["number"] == 23
    camp.delete_session(sid)
    assert camp.session_list() == []


def _export(tmp_path):
    def para(text, marks=()):
        return {"type": "paragraph", "content": [{"type": "text", "text": text, "marks": [{"type": m} for m in marks]}]}

    def res(rid, name, parent, content, **kw):
        return {"id": rid, "name": name, "parentId": parent, "pos": kw.pop("pos", "a"), "tags": [], "aliases": [],
                "isHidden": False, "documents": [{"type": "page", "name": "Main", "pos": "a", "content": {"type": "doc", "content": content}}], **kw}
    data = {"resources": [
        res("root", "Campaign Landing", None, [para("Welcome"), {"type": "extension", "attrs": {"extensionKey": "block-resource-collection"}}]),
        res("chars", "Characters", "root", [para("People")], pos="b"),
        res("john", "John Doe", "chars", [
            {"type": "panel", "content": [para("Quiet", ["em"])]},
            {"type": "bodiedExtension", "attrs": {"extensionKey": "block-secret"}, "content": [para("Secret plan")]},
        ]),
        res("log", "Campaign Log", "root", [para("The log")], pos="c"),
        res("s0", "0. The Better Job", "log", [para("They met.")]),
        res("tmpl", "Character", None, [para("Template")]),
    ], "calendars": [{"id": "c1", "name": "Eldorian"}]}
    p = tmp_path / "Sunken_Crown.json"
    p.write_text(json.dumps(data), encoding="utf-8")
    return p


def test_legendkeeper_import(tmp_path):
    src = _export(tmp_path)
    s = legendkeeper.summarize(src)
    assert s["sessions"] == 1 and s["main"] == "Campaign Landing" and s["templates"] == ["Character"]
    out = legendkeeper.import_project(src, tmp_path / "Imported", "The Sunken Crown", log=lambda *a: None)
    assert out["sessions"] == 1 and out["secrets"] == 1
    c = campaign.Campaign(tmp_path / "Imported")
    john = c.read_page("Characters/John Doe")
    assert ":::gm\nSecret plan\n:::" in john["body"]
    assert ":::callout\n*Quiet*\n:::" in john["body"]
    assert john["meta"]["tags"] == ["character"]
    assert "{{children}}" in c.read_page("index")["body"]
    assert "{{sessions}}" in c.read_page("Campaign Log")["body"]
    assert c.session_list()[0]["number"] == 0
    assert (tmp_path / "Imported" / "templates" / "Character.md").exists()
    assert (tmp_path / "Imported" / "calendar.json").exists()


def test_diagnostics_never_include_secrets_or_campaign_text(tmp_path, monkeypatch):
    monkeypatch.setenv("LORE_STUDIO_HOME", str(tmp_path / "home"))
    from studio import campaign, diagnostics, settings
    from studio.util import Task
    settings.save({"anthropic_api_key": "sk-ant-secret-value-123", "obs_password": "hunter2-obs", "hf_token": "hf_abcdefghijklmnopqrst"})
    camp = campaign.create(tmp_path / "camp", "John Doe's Campaign")
    camp.write_page("Characters/Jane Roe", {"title": "Jane Roe"}, "Jane secretly owns the lighthouse.")
    t = Task("Something broke")
    t.log("POST https://discord.com/api/webhooks/123/abcDEF with sk-ant-secret-value-123 and hunter2-obs")
    t.finish(ok=False)
    text = diagnostics.report(camp, native=True)
    for leak in ["sk-ant-secret", "hunter2-obs", "hf_abcdefgh", "webhooks/123", "lighthouse", "Jane Roe"]:
        assert leak not in text, leak
    assert "Version:" in text and "API key set" in text and "Something broke" in text and "[hidden]" in text


def test_speaker_change_splits_a_line_at_the_word():
    from studio.workers.transcribe import assign_speakers
    turns = [(0, 1.2, "SPEAKER_00"), (1.3, 4, "SPEAKER_01")]
    seg = {"start": 0, "end": 3, "speaker": "Players", "text": "Sure. I attack the goblin.",
           "words": [(0, .5, " Sure."), (1.4, 1.6, " I"), (1.6, 2, " attack"), (2, 2.2, " the"), (2.2, 3, " goblin.")]}
    out = assign_speakers([seg], turns, "Players")
    assert [(s["speaker"], s["text"]) for s in out] == [("Players 00", "Sure."), ("Players 01", "I attack the goblin.")]
    # one quick word inside someone else's sentence is a timing wobble, not a new speaker
    wobble = [(1.3, 1.6, "SPEAKER_01"), (1.6, 1.75, "SPEAKER_00"), (1.75, 4, "SPEAKER_01")]
    seg = {"start": 1.3, "end": 3, "speaker": "Players", "text": "", "words": [(1.3, 1.6, " I"), (1.6, 1.7, " uh"), (1.8, 3, " go")]}
    assert [(s["speaker"], s["text"]) for s in assign_speakers([seg], wobble, "Players")] == [("Players 01", "I uh go")]
    # without word timings, the whole line goes to whoever talks most in it
    assert assign_speakers([{"start": 1, "end": 3, "speaker": "P", "text": "x"}], turns, "")[0]["speaker"] == "SPEAKER_01"


class _Word:
    def __init__(self, a, b, w):
        self.start, self.end, self.word = a, b, w


class _Seg:
    def __init__(self, a, b, text, words=(), ratio=1.5, no_speech=0.1, logprob=-0.3):
        self.start, self.end, self.text = a, b, text
        self.words = [_Word(*w) for w in words]
        self.compression_ratio, self.no_speech_prob, self.avg_logprob = ratio, no_speech, logprob


class _Pipeline:
    def __init__(self, segs):
        self.segs, self.kwargs = segs, None

    def transcribe(self, audio, **kw):
        self.kwargs = kw
        return iter(self.segs), None


def test_whisper_chunk_becomes_timed_lines():
    from studio.workers.transcribe import transcribe_audio
    chunk = _Seg(10, 40, "Hello there. I open the door and look inside.", words=[
        (10, 10.4, " Hello"), (10.4, 10.9, " there."), (11, 11.3, " I"), (11.3, 11.6, " open"), (11.6, 11.8, " the"),
        (11.8, 12.2, " door"), (14, 14.2, " and"), (14.2, 14.5, " look"), (14.5, 15, " inside.")])
    pipe = _Pipeline([chunk])
    out = transcribe_audio(pipe, None, {}, "Jane", 0, 40)
    assert [(s["start"], s["end"], s["text"]) for s in out] == [
        (10, 10.9, "Hello there."), (11, 12.2, "I open the door"), (14, 15, "and look inside.")]
    assert pipe.kwargs["word_timestamps"] is True and pipe.kwargs["vad_parameters"]["threshold"] == 0.6


def test_whisper_loops_and_silence_are_dropped():
    from studio.workers.transcribe import transcribe_audio
    talk = [(60, 60.3, " I"), (60.3, 60.6, " cast"), (60.6, 61, " shield.")]
    thumps = [(61 + i / 10, 61.05 + i / 10, " thump") for i in range(40)]
    segs = [_Seg(0, 30, "thump " * 40, ratio=9.0),                                     # all loop
            _Seg(30, 60, "Eldoria Westmarch Doe", no_speech=0.9, logprob=-1.4),         # hints read out in silence
            _Seg(60, 66, "I cast shield. " + "thump " * 40, words=talk + thumps, ratio=6.0),  # real talk, then a loop
            _Seg(66, 68, "I roll for initiative.", no_speech=0.9, logprob=-0.2)]        # quiet but confident: real
    pipe = _Pipeline(segs)
    out = transcribe_audio(pipe, None, {}, "Jane", 0, 68)
    assert [s["text"] for s in out] == ["I cast shield.", "I roll for initiative."]
    assert out[0]["end"] == 61
    assert pipe.kwargs["beam_size"] == 5 and pipe.kwargs["vad_parameters"]["min_speech_duration_ms"] == 250


def test_hint_words_read_back_are_dropped():
    from studio.workers.transcribe import drop_hint_echoes
    hints = {"westmarch", "doe"}

    def clean(text, last=False):
        return " ".join(drop_hint_echoes(text.split(), hints, last=last))
    assert clean("Westmarch") == clean("Westmarch Jo") == clean("Doe Doe.") == ""
    assert clean("Doe Doe You walk in.") == "You walk in."
    assert clean("and the river winds through the Westmarch", last=True) == "and the river winds through the"
    # really said: spoken to, mid-sentence, or not at a chunk's end
    for said in ("Thank you, Westmarch.", "Westmarch, the door opens.", "Doe I need help.", "We ride to Westmarch.",
                 "I roll for initiative.", "Jo", "Hi, Doe.", "I am Doe.", "Go to Doe."):
        assert clean(said, last=True) == said
    assert clean("we head to Westmarch") == "we head to Westmarch"
    assert drop_hint_echoes(["O'Neil"], {"o'neil"}) == []    # glossary names keep curly apostrophes


def test_hint_echoes_leave_the_transcript():
    from studio.workers.transcribe import transcribe_audio
    talk = [(5, 5.2, " Doe"), (5.2, 5.4, " Doe"), (5.5, 5.7, " You"), (5.7, 6, " walk"), (6, 6.4, " in."),
            (7, 7.3, " Thanks,"), (7.3, 8, " Westmarch."), (8.1, 8.4, " Westmarch")]
    segs = [_Seg(0, 2, "Westmarch Jo"), _Seg(5, 9, "Doe Doe You walk in. Thanks, Westmarch. Westmarch", words=talk)]
    out = transcribe_audio(_Pipeline(segs), None, {"hotwords": "Westmarch Doe"}, "Jane", 0, 9)
    assert [(s["start"], s["text"]) for s in out] == [(5.5, "You walk in."), (7, "Thanks, Westmarch.")]


def test_hyphenated_hint_split_in_two_is_still_an_echo():
    from studio.workers.transcribe import transcribe_audio
    words = [(1, 1.3, " Doe"), (8, 9, "-Roe"), (20, 20.2, " Hi,"), (20.2, 20.5, " Doe"), (20.5, 21, "-Roe.")]
    out = transcribe_audio(_Pipeline([_Seg(0, 22, "Doe-Roe Hi, Doe-Roe.", words=words)]), None,
                           {"hotwords": "Doe-Roe"}, "Jane", 0, 22)
    assert [(s["start"], s["text"]) for s in out] == [(20, "Hi, Doe-Roe.")]
    cold = [(30, 30.2, " It's"), (30.2, 30.5, " -5"), (30.5, 31, " degrees.")]
    out = transcribe_audio(_Pipeline([_Seg(30, 31, "It's -5 degrees.", words=cold)]), None, {}, "Jane", 0, 31)
    assert out[0]["text"] == "It's -5 degrees."


def test_out_of_memory_retries_with_a_smaller_batch(capsys):
    from studio.workers.transcribe import transcribe_audio

    class Hungry(_Pipeline):
        def transcribe(self, audio, **kw):
            def segs():                 # a real GPU fails part-way through, after some lines came out
                yield self.segs[0]
                if kw["batch_size"] > 4:
                    raise RuntimeError("CUDA failed with error out of memory")
                yield from self.segs[1:]
            return segs(), None

    job = {"batch_size": 16}
    out = transcribe_audio(Hungry([_Seg(0, 2, "I roll for initiative."), _Seg(2, 4, "Nineteen.")]), None, job, "Jane", 0, 4)
    assert [s["text"] for s in out] == ["I roll for initiative.", "Nineteen."] and job["batch_size"] == 4
    assert "batch size 4" in capsys.readouterr().out

    class Broken(_Pipeline):
        def transcribe(self, audio, **kw):
            raise RuntimeError("cuDNN library not found")

    with pytest.raises(RuntimeError, match="cuDNN"):
        transcribe_audio(Broken([]), None, {"batch_size": 16}, "Jane", 0, 2)


def test_repeated_phrases_collapse():
    from studio.workers.transcribe import collapse_repeats, split_lines
    assert collapse_repeats("thump thump thump thump".split()) == ["thump"]
    said = "I'm sorry, I was going to... Thanks, my bad. " * 4 + "Anyway."
    assert " ".join(collapse_repeats(said.split())) == "I'm sorry, I was going to... Thanks, my bad. Anyway."
    assert collapse_repeats("no no I mean yes".split()) == "no no I mean yes".split()
    assert collapse_repeats("x x x y x x x y x x x y".split()) == ["x", "y"]
    assert collapse_repeats("go go go now".split(), keep=0) == ["now"]
    words = [(0, .2, " Hi"), (.2, .4, " hi"), (.4, .6, " Hi!"), (.6, 1, " there")]
    assert collapse_repeats(words, key=lambda w: w[2]) == [(.4, .6, " Hi!"), (.6, 1, " there")]
    quoted = [(0, .5, ' "Stop."'), (.6, 1, " Okay")]
    assert len(split_lines(quoted)) == 2


def test_before_session_checklist(tmp_path, monkeypatch):
    monkeypatch.setenv("LORE_STUDIO_HOME", str(tmp_path / "home"))
    from studio import api as api_mod
    a = api_mod.Api()
    a.create_campaign(str(tmp_path / "Camp"), "John Doe's Game")
    s1, s2 = a.new_session("One", 1), a.new_session("Two", 2)
    starters = a.checklist_start()["items"]
    assert len(starters) >= 3 and a.checklist_start()["items"] == starters      # starting twice doesn't double up
    st = a.checklist_add(s1, "Print Jane Roe's handout", every=False)        # just this session
    once = next(x for x in st["items"] if x["once"])
    st = a.checklist_toggle(s1, starters[0]["id"], True)
    st = a.checklist_toggle(s1, once["id"], True)
    assert st["total"] == len(starters) + 1 and st["left"] == len(starters) - 1
    # session two: fresh ticks, no one-off reminder from session one
    st2 = a.checklist(s2)
    assert st2["total"] == len(starters) and st2["left"] == len(starters)
    # reminders for every session can be added, reworded, moved and removed
    a.checklist_add(None, "Charge the headphones", every=True)
    last = a.checklist_template()["items"][-1]
    a.checklist_edit(last["id"], "Charge the headphones and mic")
    items = a.checklist_move(last["id"], -1)["items"]
    assert items[-2]["text"] == "Charge the headphones and mic"
    a.checklist_remove(None, starters[0]["id"])
    assert starters[0]["id"] not in [x["id"] for x in a.checklist(s1)["items"]]
    with pytest.raises(Exception):
        a.checklist_add(s1, "   ")


def test_models_that_refuse_forced_tools_still_answer(monkeypatch):
    """Some models answer 400 to tool_choice "tool"; Lore Studio asks in words instead, and remembers."""
    import io, json as _json, urllib.error
    from studio import claude
    monkeypatch.setattr(claude, "key", lambda: "sk-ant-test")
    seen = []

    def opener(req, timeout=None):
        body = _json.loads(req.data)
        seen.append(body.get("tool_choice"))
        if body.get("tool_choice", {}).get("type") == "tool":
            raise urllib.error.HTTPError(req.full_url, 400, "Bad Request", {}, io.BytesIO(_json.dumps(
                {"error": {"message": 'tool_choice: type "tool" and "any" are not supported for this model.'}}).encode()))
        assert "Answer only by calling the suggest_tags tool" in body["system"][-1]["text"]
        reply = {"content": [{"type": "text", "text": 'Here you go: {"tags": ["harbour", "John Doe"]}'}], "usage": {}}
        return type("R", (), {"__enter__": lambda s: s, "__exit__": lambda s, *a: None, "read": lambda s: _json.dumps(reply).encode()})()

    tool = {"name": "suggest_tags", "input_schema": {"type": "object"}}
    for _ in range(2):
        r = claude.message("claude-test-model", ["Tag it."], [{"role": "user", "content": "x"}], tools=[tool],
                           tool_choice={"type": "tool", "name": "suggest_tags"}, opener=opener)
        assert claude.tool_input(r, "suggest_tags") == {"tags": ["harbour", "John Doe"]}
    assert seen == [{"type": "tool", "name": "suggest_tags"}, {"type": "auto"}, {"type": "auto"}]   # the refusal happens once


def test_dropped_css_themes(monkeypatch, tmp_path):
    """A dropped .css theme is saved in the data folder, can replace itself, and turning it off
    happens on its own when the theme in use is deleted."""
    monkeypatch.setenv("LORE_STUDIO_HOME", str(tmp_path))
    from studio import settings
    from studio.api import Api
    api = Api()
    r = api.add_css_theme("Starry Sky.css", "body { color: pink; }")
    assert r["name"] == "Starry Sky" and [t["id"] for t in r["themes"][0]["themes"]] == ["Starry Sky"]
    assert api.add_css_theme("../../evil.css", "x")["name"] == "evil"            # no leaving the folder
    assert (tmp_path / "css-themes" / "evil.css").exists()
    api.add_css_theme("Starry Sky.css", "body { color: lilac; }")                   # same name replaces
    assert api.css_theme("Starry Sky") == "body { color: lilac; }"
    assert api.css_theme("missing") == ""
    with pytest.raises(RuntimeError):
        api.add_css_theme("big.css", "a" * (9 * 1024 * 1024))
    settings.save({"theme": {**settings.load()["theme"], "css": "Starry Sky"}})
    assert [t["id"] for t in api.delete_css_theme("Starry Sky")[0]["themes"]] == ["evil"]
    assert settings.load()["theme"]["css"] == ""
    assert api.bootstrap()["css_themes"][0]["themes"][0]["id"] == "evil"


def test_release_notes_come_from_the_pull_request():
    sys.path.insert(0, str(ROOT / ".github"))
    import release_notes as rn
    body = ("Intro\n\n## Testing\n- ok\n\n## Suggested release notes (v1.3.0)\n"
            "> **Character tags.** One click.\n>\n> - Undo works\n\n## ✨ New\n- More")
    assert rn.notes_section(body) == "**Character tags.** One click.\n\n- Undo works\n\n## ✨ New\n- More"
    tpl = "## Release notes\n<!-- hint -->\n**New thing.**\n"
    assert rn.notes_section(tpl) == "**New thing.**"
    assert rn.notes_section("## Release notes\n<!-- hint -->\n") is None
    assert rn.notes_section("## Release notes\nShort.\n\n---\n_footer_") == "Short."
    assert rn.build("Fix a typo", "no notes here", "7") == "- Fix a typo\n\n<sub>From #7</sub>\n"
    assert re.fullmatch(r"\d+\.\d+\.\d+", rn.version())


def test_release_notes_roll_up_unreleased_pull_requests():
    """Pull requests merged without a version bump are released with the next bump, newest first."""
    sys.path.insert(0, str(ROOT / ".github"))
    import release_notes as rn
    earlier = [{"number": 12, "title": "Quiet fix", "body": "no section"},
               {"number": 11, "title": "Big thing", "body": "## Release notes\n**Big thing.** Yay."}]
    notes = rn.build("Bump", "## Release notes\n**Newest.**", "13", earlier)
    assert notes == "**Newest.**\n\n- Quiet fix\n\n**Big thing.** Yay.\n\n<sub>From #13, #12, #11</sub>\n"
    # "None" leaves a behind-the-scenes pull request out
    assert rn.build("Bump", "## Release notes\n**Newest.**", "13", [{"number": 9, "title": "CI", "body": "## Release notes\nNone."}]) == "**Newest.**\n\n<sub>From #13</sub>\n"
    # a manual run has no pull request of its own
    assert rn.build("", "", "", earlier[1:]) == "**Big thing.** Yay.\n\n<sub>From #11</sub>\n"
    # nothing has notes, but docs/release-notes/<version>.md does
    assert rn.build("Bump", "", "13", [], fallback="## Notes\n- x\n").startswith("## Notes\n- x\n\n<sub>From #13")
    assert rn.build("", "", "", [], app="Lore Studio", ver="0.13.0") == "Lore Studio 0.13.0\n"


def test_first_name_links_skip_titles_and_articles(tmp_path):
    """A character page called "The Wanderer" or "Lady Ashen" must not turn every "The" or "Lady" into a link."""
    campaign.create(tmp_path / "camp", "Test")
    c = campaign.Campaign(tmp_path / "camp")
    for title in ("The Wanderer", "Lady Ashen", "John Doe"):
        (c.lore / f"{title}.md").write_text(f"---\ntitle: {title}\ntags: [character]\n---\n\nHi.\n", encoding="utf-8")
    names = {n for n, _ in c.link_names()}
    assert "John" in names and "The Wanderer" in names and "Lady Ashen" in names
    assert "The" not in names and "Lady" not in names


def test_relationships_both_ways_and_on_the_graph(tmp_path):
    campaign.create(tmp_path / "camp", "Test")
    c = campaign.Campaign(tmp_path / "camp")
    for title in ("John Doe", "Jane Roe", "The Guild"):
        (c.lore / f"{title}.md").write_text(f"---\ntitle: {title}\n---\n\nHi.\n", encoding="utf-8")
    c.set_relations("John Doe", [{"kind": "rival", "target": "Jane Roe"}, {"kind": "member", "target": "The Guild"},
                                 {"kind": "made-up", "target": "Nobody Yet"}])
    assert "relations: [\"rival: Jane Roe\", \"member: The Guild\", \"other: Nobody Yet\"]" in (c.lore / "John Doe.md").read_text()
    mine = c.relations("John Doe")
    assert [(r["kind"], r["id"]) for r in mine["out"]] == [("rival", "Jane Roe"), ("member", "The Guild"), ("other", None)]
    assert c.relations("The Guild")["in"] == [{"kind": "member", "id": "John Doe", "title": "John Doe", "gm": False}]
    assert sorted(c.graph()["rel_edges"]) == [["John Doe", "Jane Roe", "rival"], ["John Doe", "The Guild", "member"]]
    # saving the page in the editor keeps them
    page = c.read_page("John Doe")
    c.write_page("John Doe", page["meta"], "New text.")
    assert len(c.relations("John Doe")["out"]) == 3


def test_relationships_with_a_colon_in_the_title_and_no_duplicates(tmp_path):
    campaign.create(tmp_path / "camp", "Test")
    c = campaign.Campaign(tmp_path / "camp")
    for title in ("Jane Roe", "Captain: The Grey"):
        (c.lore / f"{title.replace(':', '_')}.md").write_text(f"---\ntitle: \"{title}\"\n---\n\nHi.\n", encoding="utf-8")
    out = c.set_relations("Jane Roe", [{"kind": "rival", "target": "Captain: The Grey"}, {"kind": "rival", "target": "Captain: The Grey"}])["out"]
    assert [(r["kind"], r["title"], r["id"]) for r in out] == [("rival", "Captain: The Grey", "Captain_ The Grey")]


def test_deleted_campaigns_leave_the_recent_list(tmp_path, monkeypatch):
    monkeypatch.setenv("LORE_STUDIO_HOME", str(tmp_path / "home"))
    from studio import api as api_mod, settings
    from studio.api import campaigns
    a = api_mod.Api()
    a.create_campaign(str(tmp_path / "Folder" / "Gone"), "John Doe's Game")
    a.create_campaign(str(tmp_path / "Kept"), "Jane Roe's Game")
    offline = {"path": str(tmp_path / "Drive" / "Camp"), "name": "On a drive that's not plugged in"}
    settings.save({"recent_campaigns": settings.get("recent_campaigns") + [offline]})
    shutil.rmtree(tmp_path / "Folder")   # deleted along with the folder it was in
    real = campaigns._drive_present
    monkeypatch.setattr(campaigns, "_drive_present", lambda p: "Drive" not in str(p) and real(p))
    recent = a.bootstrap()["settings"]["recent_campaigns"]
    assert [r["name"] for r in recent] == ["Jane Roe's Game", "On a drive that's not plugged in"]
