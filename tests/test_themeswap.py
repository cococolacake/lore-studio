"""Quick theme swap (web/js/themeswap.js): stepping through a pack and picking a surprise theme."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
pytestmark = pytest.mark.skipif(not shutil.which("node"), reason="needs Node.js")

LIST = [
    {"pack": "Sweets", "themes": [{"id": "Sweets/Blueberry"}, {"id": "Sweets/Peach"}, {"id": "Sweets/Watermelon"}]},
    {"pack": "Solo", "themes": [{"id": "Solo/Only"}]},
    {"pack": "", "themes": [{"id": "Starry Sky"}, {"id": "Mint"}]},
]


def run(expr):
    script = (f'import {{ nextTheme, surprise }} from "{(ROOT / "web/js/themeswap.js").as_uri()}";\n'
              f"const list = {json.dumps(LIST)};\n"
              f"process.stdout.write(JSON.stringify({expr}));")
    out = subprocess.run(["node", "--input-type=module", "-e", script], capture_output=True, text=True)
    assert out.returncode == 0, out.stderr
    return json.loads(out.stdout)


def test_next_theme_steps_through_the_pack_and_wraps():
    assert run('[nextTheme(list, "Sweets/Blueberry", 1), nextTheme(list, "Sweets/Watermelon", 1), '
               'nextTheme(list, "Sweets/Blueberry", -1), nextTheme(list, "Mint", 1)]') == \
        ["Sweets/Peach", "Sweets/Blueberry", "Sweets/Watermelon", "Starry Sky"]


def test_next_theme_with_none_in_use_starts_at_the_first_pack():
    assert run('[nextTheme(list, "", 1), nextTheme(list, "Gone/Theme", -1), nextTheme([], "", 1)]') == \
        ["Sweets/Blueberry", "Sweets/Blueberry", ""]


def test_surprise_never_picks_the_theme_in_use():
    picks = run('[0, 0.34, 0.5, 0.99].map((r) => surprise(list, "Sweets/Peach", () => r))')
    assert set(picks) == {"Sweets/Blueberry", "Sweets/Watermelon"}
    assert run('[surprise(list, "Solo/Only"), surprise(list, "", () => 0)]') == ["", "Sweets/Blueberry"]
