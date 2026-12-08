"""Settings > Appearance > Sidebar: the saved layout is kept, and merged with the built-in one (web/js/sidebar.js)."""
import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

DEFAULT = [["play", "Play", ["home", "live", "sessions", "party"]],
           ["world", "World", ["lore", "maps", "calendar", "timeline"]],
           ["tools", "Tools", ["monsters", "boards", "threads", "clocks", "handouts", "graph", "chat"]]]


def run(saved, ai_off=False):
    res = subprocess.run(["node", str(ROOT / "tests" / "sidebar.mjs")], input=json.dumps({"saved": saved, "aiOff": ai_off}),
                         capture_output=True, text=True, encoding="utf-8", check=True)
    return json.loads(res.stdout)


def layout(saved):
    return run(saved)["layout"]


def test_saved_sidebar_round_trips(tmp_path, monkeypatch):
    monkeypatch.setenv("LORE_STUDIO_HOME", str(tmp_path))
    from studio import settings
    assert settings.load()["sidebar"] == {}
    saved = {"groups": {"play": ["live", "home"]}, "hidden": ["graph", "search"]}
    settings.save({"sidebar": saved})
    assert settings.load()["sidebar"] == saved


needs_node = pytest.mark.skipif(not shutil.which("node"), reason="needs Node.js")


@needs_node
def test_empty_layout_is_the_default():
    assert layout({}) == DEFAULT


@needs_node
def test_moved_pages_keep_their_spot_and_new_ones_come_back():
    saved = {"groups": {
        "play": ["live", "home", "graph"],                 # graph moved up from Tools; sessions and party missing (added "later")
        "world": [],                                      # emptied
        "tools": ["maps", "lore", "monsters", "gone"],    # "gone" no longer exists
    }}
    got = dict((g, ids) for g, _, ids in layout(saved))
    assert got["play"] == ["live", "sessions", "party", "home", "graph"]   # each after its default neighbour, live
    assert got["world"] == ["calendar", "timeline"]
    assert got["tools"] == ["maps", "lore", "monsters", "boards", "threads", "clocks", "handouts", "chat"]


@needs_node
def test_a_page_listed_twice_stays_in_its_first_group():
    got = dict((g, ids) for g, _, ids in layout({"groups": {"play": ["home", "maps"], "world": ["maps"]}}))
    assert got["play"] == ["home", "live", "sessions", "party", "maps"] and "maps" not in got["world"]


@needs_node
def test_rail_skips_hidden_pages_and_emptied_groups():
    rail = run({"hidden": ["lore", "maps", "calendar", "timeline", "graph", "home"]})["rail"]
    assert rail == [["Play", ["live", "sessions", "party"]],
                    ["Tools", ["monsters", "boards", "threads", "clocks", "handouts", "chat"]]]


@needs_node
def test_rail_leaves_out_chat_while_ai_is_off():
    assert "chat" not in run({}, ai_off=True)["rail"][-1][1]
    assert "chat" in run({}, ai_off=False)["rail"][-1][1]
