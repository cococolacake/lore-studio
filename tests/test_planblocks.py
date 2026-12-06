"""The block editor's view of a plan (web/js/planblocks.js): plan.md -> blocks -> plan.md must not change the notes."""
import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from studio import demo, frontmatter, plans  # noqa: E402
from tests.test_plans import BLOCKY, PLAN  # noqa: E402

pytestmark = pytest.mark.skipif(not shutil.which("node"), reason="needs Node.js")

MESSY = """Loose words before any scene.

## A Scene {#s3 .branch tag="Side quest" short="Quest"}
Text right under the heading.
:::read Read aloud · The gate
Rain on the stones.

Jane Roe: "State your business."
:::
- **A beat.** With a quote under it.
  > "Go on, then."

- A second list after a gap.
:::madeup with words
Kept as it was written.
:::
:::act The Archive | Keeper
:::read
Dust.
:::
- Ask about the map.
:::
| Item | Price |
|---|---|
| Rope | 1 gp |
:::note
"""


def through_blocks(texts):
    res = subprocess.run(["node", str(ROOT / "tests" / "planblocks.mjs")], input=json.dumps({"texts": texts}),
                         capture_output=True, text=True, encoding="utf-8", check=True)
    return json.loads(res.stdout)


def test_plans_survive_the_block_editor():
    texts = [PLAN, BLOCKY, MESSY, demo.PLAN_4, plans.TEMPLATE.format(title="New", campaign="C", previously=plans.PREVIOUSLY.format(recap="They met.")), ""]
    for src, got in zip(texts, through_blocks(texts)):
        assert plans.render(got["text"]) == plans.render(src)
        assert plans.word_count(got["text"]) == plans.word_count(src)
        assert through_blocks([got["text"]])[0]["text"] == got["text"]            # a second pass changes nothing


def test_blocks_are_what_the_plan_says():
    blocky, messy = through_blocks([BLOCKY, MESSY])
    assert blocky["title"] == "Market Day"
    assert blocky["scenes"] == [
        ["Always up", "always", ["note"]],
        ["The Market", "", [["columns", [["Stalls", ["read"]], ["", ["image", "text"]]]]]],
        ["The Docks", "", ["text"]]]
    assert messy["scenes"][0] == [None, "", ["text"]]
    assert messy["scenes"][1] == ["A Scene", "custom", ["text", "read", "text", "text", "madeup", "act", "text", "note"]]
    assert ":::madeup with words\nKept as it was written.\n:::" in messy["text"]
    assert '{#s3 .branch tag="Side quest" short="Quest"}' in messy["text"]      # options written by hand are left alone


def test_session_details_edit_one_line_of_frontmatter():
    got = through_blocks([PLAN, "## Only a scene\n"])
    meta, _ = frontmatter.parse(got[0]["retitled"])
    assert meta["title"] == 'Tide & "Bone"' and meta["lede"] == "A new line." and meta["first_scene"] == 6
    assert meta["eyebrow"] == "1984"                                              # still words, not a number
    meta, body = frontmatter.parse(got[1]["retitled"])
    assert meta == {"title": 'Tide & "Bone"', "eyebrow": "1984", "lede": "A new line."} and body.startswith("## Only a scene")


def test_cues_find_what_they_point_at_even_after_a_rename():
    cue = "scene: The Tavern #s1\nplay: Old Name #p1\nstop: Rain\nplace: Goblin x3\nroll: Gone #t9\nstop all\n# not a step, but kept\nscene: Level x2"
    inv = {"scenes": [{"id": "s1", "name": "The Tavern"}], "tables": [], "actors": [{"id": "a1", "name": "goblin"}],
           "playlists": [{"id": "p1", "name": "Tavern Night", "sounds": [{"id": "x1", "name": "Rain"}]}]}
    res = subprocess.run(["node", str(ROOT / "tests" / "planblocks.mjs")], input=json.dumps({"cue": cue, "inv": inv}),
                         capture_output=True, text=True, encoding="utf-8", check=True)
    got = json.loads(res.stdout)
    assert got["text"] == cue                                                                  # lines it doesn't know are kept
    assert got["acts"][3] == {"do": "place", "name": "Goblin", "id": "", "count": 3}
    assert got["acts"][7] == {"do": "scene", "name": "Level x2", "id": ""}                     # only tokens come in numbers
    assert got["found"] == ["The Tavern", "Tavern Night", "Rain", "goblin", None, "all", None]  # by id first, then by name


def test_a_cue_renders_as_one_button():
    html = plans.render("## Inn\n:::cue Enter the inn\nscene: The Tavern #s1\nplace: Goblin x3\nstop all\n:::\n")
    assert '<span class="nm">&#9654;&#xFE0E; Enter the inn</span><span class="ln">Go to The Tavern · Place Goblin ×3 · Stop all sound</span>' in html
    assert "&quot;id&quot;: &quot;s1&quot;" in html and "&quot;count&quot;: 3" in html
    assert through_blocks(["## Inn\n:::cue Enter the inn\nscene: The Tavern #s1\n:::\n"])[0]["scenes"] == [["Inn", "", ["cue"]]]


def test_lore_pages_survive_the_block_editor():
    page = "# Millbrook\nA market town.\n\n## People\n- [[John Doe]]\n\n:::gm The truth\nThe mayor is a [[doppelganger]].\n\n:::callout\nNested.\n:::\n:::\n\n```\ncode\n\n\n## not a heading\n```\n\n{{children}}\n"
    res = subprocess.run(["node", str(ROOT / "tests" / "planblocks.mjs")], input=json.dumps({"pages": [page, ""]}),
                         capture_output=True, text=True, encoding="utf-8", check=True)
    got, empty = json.loads(res.stdout)
    assert got["text"] == page and got["types"] == ["text", "text", "gm", "text", "text"]      # headings stay text, and the code block is whole
    assert empty["text"].strip() == ""
