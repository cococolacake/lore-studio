"""CSS themes and theme packs: loose themes, zip packs, swatches and the in-use setting."""
import base64
import io
import json
import zipfile

import pytest

BLUE = ":root { --theme-modes: light; --accent: #5B6CFF; --bg: #F4F6FF; }"
PEACH = ":root { --accent: rgb(255, 170, 140); --bg: linear-gradient(red, blue); }"


def _zip(files):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, text in files.items():
            z.writestr(name, text)
    return {"name": "Sweets.zip", "data": base64.b64encode(buf.getvalue()).decode()}


@pytest.fixture
def api(tmp_path, monkeypatch):
    monkeypatch.setenv("LORE_STUDIO_HOME", str(tmp_path / "home"))
    from studio import api as api_mod
    return api_mod.Api()


def test_clean_id_keeps_one_pack_level():
    from studio.csstheme import clean_id
    assert clean_id("Blueberry.css") == "Blueberry"
    assert clean_id("Sweets/Blueberry") == "Sweets/Blueberry"
    assert clean_id("Sweets\\Blueberry.css") == "Sweets/Blueberry"
    assert clean_id("../../etc/Sweets/Peach") == "Sweets/Peach"
    assert clean_id("../..") == "My theme"


def test_pack_zip_import_flattens_and_reads_swatches(api):
    r = api.add_css_pack(_zip({
        "Sweets/themes/Blueberry.css": BLUE,
        "Peach.css": PEACH,
        "../escape.css": "x",
        "__MACOSX/._Peach.css": "junk",
        "readme.txt": "hi",
    }))
    assert r["pack"] == "Sweets" and r["id"] == "Sweets/Blueberry" and r["count"] == 3
    sweets = r["themes"][0]
    assert sweets["pack"] == "Sweets"
    assert [t["id"] for t in sweets["themes"]] == ["Sweets/Blueberry", "Sweets/escape", "Sweets/Peach"]
    blue = sweets["themes"][0]
    assert blue["swatch"] == ["#5B6CFF", "#F4F6FF"] and blue["light_only"]
    peach = sweets["themes"][2]
    assert peach["swatch"] == ["rgb(255, 170, 140)"] and not peach["light_only"]
    assert api.css_theme("Sweets/Blueberry") == BLUE


def test_manifest_names_the_pack_and_overrides_swatches(api):
    manifest = json.dumps({"name": "Fruit Salad", "swatches": {"Peach": "#FFB38A", "Blueberry": "var(--x)"}})
    r = api.add_css_pack(_zip({"pack.json": manifest, "Peach.css": PEACH, "Blueberry.css": BLUE}))
    assert r["pack"] == "Fruit Salad"
    themes = {t["name"]: t for t in r["themes"][0]["themes"]}
    assert themes["Peach"]["swatch"][0] == "#FFB38A"
    assert themes["Blueberry"]["swatch"][0] == "#5B6CFF"   # not a colour, so ignored


def test_installed_pack_asks_then_updates_or_replaces(api):
    api.add_css_pack(_zip({"Blueberry.css": BLUE, "Peach.css": PEACH}))
    api.add_css_theme("Mint.css", "a{}", "Sweets")
    assert api.add_css_pack(_zip({"Peach.css": "new"})) == {"exists": "Sweets"}
    assert api.css_theme("Sweets/Peach") == PEACH   # nothing written yet

    r = api.add_css_pack(_zip({"Peach.css": "new"}), "update")
    assert [t["name"] for t in r["themes"][0]["themes"]] == ["Blueberry", "Mint", "Peach"]
    assert api.css_theme("Sweets/Peach") == "new"

    r = api.add_css_pack(_zip({"Peach.css": "newer"}), "replace")
    assert [t["name"] for t in r["themes"][0]["themes"]] == ["Peach"]


def test_bad_zips_are_refused(api):
    with pytest.raises(RuntimeError, match="no .css"):
        api.add_css_pack(_zip({"readme.txt": "hi"}))
    with pytest.raises(RuntimeError, match="couldn't be opened"):
        api.add_css_pack({"name": "x.zip", "data": base64.b64encode(b"not a zip").decode()})


def test_loose_themes_stay_ungrouped_and_old_settings_work(api):
    from studio import settings
    r = api.add_css_theme("Starry Sky.css", "body{}")
    assert r == {"name": "Starry Sky", "replaced": False, "themes": r["themes"]}
    assert api.add_css_theme("Starry Sky.css", "body{color:red}")["replaced"]
    api.add_css_pack(_zip({"Starry Sky.css": BLUE}))
    packs = api.list_css_themes()
    assert [p["pack"] for p in packs] == ["Sweets", ""]   # ungrouped last, same name in a pack is separate
    assert api.css_theme("Starry Sky") == "body{color:red}"

    settings.save({"theme": {**settings.load()["theme"], "css": "Starry Sky"}})   # a setting from before packs
    api.delete_css_theme("Sweets/Starry Sky")
    assert settings.load()["theme"]["css"] == "Starry Sky"
    api.delete_css_theme("Starry Sky")
    assert settings.load()["theme"]["css"] == ""


def test_deleting_a_packs_last_theme_removes_the_pack(api):
    from studio import paths
    api.add_css_pack(_zip({"pack.json": "{}", "Peach.css": PEACH}))
    assert api.delete_css_theme("Sweets/Peach") == []
    assert not (paths.sub("css-themes") / "Sweets").exists()


def _in_use():
    from studio import settings
    return settings.load()["theme"].get("css")


def _use(theme_id):
    from studio import settings
    settings.save({"theme": {**settings.load()["theme"], "css": theme_id}})


def test_rename_pack_follows_the_theme_in_use(api):
    api.add_css_pack(_zip({"pack.json": json.dumps({"name": "Sweets"}), "Peach.css": PEACH, "Blueberry.css": BLUE}))
    _use("Sweets/Peach")
    r = api.rename_css_pack("Sweets", "Fruit")
    assert r["pack"] == "Fruit" and [p["pack"] for p in r["themes"]] == ["Fruit"]
    assert _in_use() == "Fruit/Peach" and api.css_theme("Fruit/Peach") == PEACH
    api.add_css_theme("Mint.css", "a{}", "Other")
    with pytest.raises(RuntimeError, match="already a pack"):
        api.rename_css_pack("Fruit", "Other")


def test_move_theme_between_packs_and_ungrouped(api):
    api.add_css_pack(_zip({"Peach.css": PEACH, "Blueberry.css": BLUE}))
    _use("Sweets/Peach")
    r = api.move_css_theme("Sweets/Peach", "Fruit")
    assert r["id"] == "Fruit/Peach" and _in_use() == "Fruit/Peach"
    r = api.move_css_theme("Fruit/Peach", "")
    assert r["id"] == "Peach" and _in_use() == "Peach"
    assert [p["pack"] for p in r["themes"]] == ["Sweets", ""]   # the emptied Fruit pack is gone
    api.add_css_theme("Peach.css", "other", "Sweets")
    with pytest.raises(RuntimeError, match="already has a theme"):
        api.move_css_theme("Peach", "Sweets")


def test_delete_pack_clears_the_theme_in_use(api):
    api.add_css_pack(_zip({"Peach.css": PEACH}))
    api.add_css_theme("Mint.css", "a{}")
    _use("Sweets/Peach")
    with pytest.raises(RuntimeError, match="no pack"):
        api.delete_css_pack("..")   # a path, not a pack name
    items = api.delete_css_pack("Sweets")
    assert [p["pack"] for p in items] == [""] and _in_use() == ""


def test_export_then_import_gives_back_the_same_pack(api, tmp_path):
    from studio import csstheme
    api.add_css_pack(_zip({"pack.json": json.dumps({"name": "Sweets", "swatches": {"Peach": "#FFB38A"}}),
                           "Peach.css": PEACH, "Blueberry.css": BLUE}))
    before = api.list_css_themes()
    out = csstheme.export_pack("Sweets", tmp_path / "out")
    assert out.name == "Sweets.zip"
    assert csstheme.export_pack("Sweets", tmp_path / "out").name == "Sweets (2).zip"   # never overwrites
    api.delete_css_pack("Sweets")
    r = api.add_css_pack({"path": str(out)})
    assert r["pack"] == "Sweets" and api.list_css_themes() == before
