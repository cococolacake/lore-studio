"""CSS themes: .css files you drop into Settings > Appearance, alone or as a pack (.zip).

They live in the data folder (css-themes/), so app updates never touch them. A pack is a subfolder;
loose files at the top are ungrouped. A theme's id is "Pack/Theme", or just "Theme" when ungrouped.
The one in use is named by settings theme["css"] and is loaded before web/css/custom.css, so
custom.css still wins.
"""
import base64
import io
import json
import re
import shutil
import zipfile
from pathlib import Path

from . import paths
from .util import safe_name

MAX_BYTES = 8 * 1024 * 1024        # themes with embedded fonts and pictures are ~250 KB; this is plenty
MAX_PACK_BYTES = 64 * 1024 * 1024
MANIFEST = "pack.json"

_COLOUR = re.compile(r"^(#[0-9a-f]{3,8}|(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\([^()]*\))$", re.I)
_LIGHT_ONLY = re.compile(r"--theme-modes\s*:\s*light\s*[;}]", re.I)
_looks = {}   # path -> (mtime, accent, bg, light_only)


def _dir() -> Path:
    return paths.sub("css-themes")


def _base(name):
    return re.split(r"[\\/]", name)[-1]


def clean_name(name):
    name = _base(str(name or ""))
    if name.lower().endswith(".css"):
        name = name[:-4]
    name = safe_name(name.strip().strip("."))
    return name[:80] or "My theme"


def clean_id(theme_id):
    """'Pack/Theme' or 'Theme', made safe. Anything deeper keeps only its last two parts."""
    parts = [p for p in re.split(r"[\\/]+", str(theme_id or "")) if p.strip(" .")]
    return "/".join(clean_name(p) for p in parts[-2:]) or "My theme"


def _file(theme_id) -> Path:
    return _dir() / f"{clean_id(theme_id)}.css"


def _colour(text, var):
    m = re.search(rf"{var}\s*:\s*([^;{{}}]+)", text)
    value = m.group(1).strip() if m else ""
    return value if _COLOUR.match(value) else None


def _look(f: Path):
    """The theme's accent and background colours and whether it's light only, read from its CSS."""
    mtime = f.stat().st_mtime
    hit = _looks.get(f)
    if not hit or hit[0] != mtime:
        text = f.read_text(encoding="utf-8", errors="replace")
        hit = _looks[f] = (mtime, _colour(text, "--accent"), _colour(text, "--bg"), bool(_LIGHT_ONLY.search(text)))
    return hit[1:]


def _manifest(folder: Path):
    try:
        data = json.loads((folder / MANIFEST).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def _themes(folder: Path, pack=""):
    overrides = _manifest(folder).get("swatches") if pack else None
    out = []
    for f in sorted(folder.glob("*.css"), key=lambda f: f.stem.lower()):
        accent, bg, light_only = _look(f)
        own = overrides.get(f.stem) if isinstance(overrides, dict) else None
        if isinstance(own, str) and _COLOUR.match(own.strip()):
            accent = own.strip()
        out.append({"id": f"{pack}/{f.stem}" if pack else f.stem, "name": f.stem, "size": f.stat().st_size,
                    "swatch": [c for c in (accent, bg) if c], "light_only": light_only})
    return out


def list_themes():
    """Packs in name order, then the ungrouped themes (pack "") last."""
    packs = [{"pack": d.name, "themes": _themes(d, d.name)}
             for d in sorted(_dir().iterdir(), key=lambda d: d.name.lower()) if d.is_dir()]
    packs = [p for p in packs if p["themes"]]
    loose = _themes(_dir())
    return packs + ([{"pack": "", "themes": loose}] if loose else [])


def _check(text):
    if not isinstance(text, str):
        raise RuntimeError("That file couldn't be read as text.")
    if "\x00" in text:
        raise RuntimeError("That doesn't look like a CSS file.")
    if len(text.encode("utf-8")) > MAX_BYTES:
        raise RuntimeError("That CSS file is over 8 MB, which is too big for a theme.")


def add(name, text, pack=""):
    """Save a theme, into a pack if one is named (replacing one with the same name there).
    Returns (theme id, replaced?, the list)."""
    _check(text)
    theme_id = clean_id(f"{clean_name(pack)}/{clean_name(name)}" if (pack or "").strip() else clean_name(name))
    f = _file(theme_id)
    replaced = f.is_file()
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(text, encoding="utf-8")
    return theme_id, replaced, list_themes()


def add_from_path(path):
    p = Path(path)
    if p.suffix.lower() != ".css":
        raise RuntimeError("Pick a .css file.")
    if p.stat().st_size > MAX_BYTES:
        raise RuntimeError("That CSS file is over 8 MB, which is too big for a theme.")
    return add(p.name, p.read_text(encoding="utf-8", errors="replace"))


def add_pack(source, mode=""):
    """Install a pack from a .zip: source is {"path": ...} or {"name": file name, "data": base64}.
    Only .css files and pack.json are taken; folders inside the zip are flattened.
    If the pack is already installed and mode isn't "update" (keep themes the zip doesn't have) or
    "replace" (remove the old pack first), nothing is written and {"exists": pack} comes back."""
    if source.get("path"):
        p = Path(source["path"])
        if p.suffix.lower() != ".zip":
            raise RuntimeError("Pick a .zip file.")
        zip_name, raw = p.name, p
    else:
        zip_name, raw = source.get("name") or "Theme pack.zip", io.BytesIO(base64.b64decode(source.get("data") or ""))
    try:
        z = zipfile.ZipFile(raw)
    except zipfile.BadZipFile:
        raise RuntimeError("That .zip file couldn't be opened.") from None
    with z:
        members = [i for i in z.infolist() if not i.is_dir() and not i.filename.startswith("__MACOSX/")
                   and not _base(i.filename).startswith("._")]
        css = [i for i in members if i.filename.lower().endswith(".css")]
        manifest = next((i for i in members if _base(i.filename) == MANIFEST), None)
        if not css:
            raise RuntimeError("That .zip has no .css themes in it.")
        if any(i.file_size > MAX_BYTES for i in css):
            raise RuntimeError("A theme in that .zip is over 8 MB, which is too big for a theme.")
        if sum(i.file_size for i in css) > MAX_PACK_BYTES:
            raise RuntimeError("That pack is over 64 MB, which is too big.")
        info = {}
        if manifest and manifest.file_size < 1024 * 1024:
            try:
                info = json.loads(z.read(manifest).decode("utf-8"))
            except ValueError:
                info = {}
        info = info if isinstance(info, dict) else {}
        pack = clean_name(info.get("name") if isinstance(info.get("name"), str) else Path(zip_name).stem)
        folder = _dir() / pack
        if folder.is_dir() and mode not in ("update", "replace"):
            return {"exists": pack}
        texts = {clean_name(i.filename): z.read(i).decode("utf-8", errors="replace") for i in css}
    for text in texts.values():
        _check(text)
    if mode == "replace":
        shutil.rmtree(folder, ignore_errors=True)
    folder.mkdir(parents=True, exist_ok=True)
    for name, text in texts.items():
        (folder / f"{name}.css").write_text(text, encoding="utf-8")
    if info:
        (folder / MANIFEST).write_text(json.dumps(info, indent=2, ensure_ascii=False), encoding="utf-8")
    return {"pack": pack, "id": f"{pack}/{min(texts, key=str.lower)}", "count": len(texts), "themes": list_themes()}


def read(theme_id):
    f = _file(theme_id)
    return f.read_text(encoding="utf-8", errors="replace") if theme_id and f.is_file() else ""


def _drop_if_empty(folder: Path):
    if folder != _dir() and not any(folder.glob("*.css")):   # the pack's last theme went
        shutil.rmtree(folder, ignore_errors=True)


def delete(theme_id):
    f = _file(theme_id)
    if f.is_file():
        f.unlink()
    _drop_if_empty(f.parent)
    return list_themes()


def _pack_dir(pack) -> Path:
    folder = _dir() / clean_name(pack)
    if clean_name(pack) != pack or not folder.is_dir():   # only a real pack's own name, never a path
        raise RuntimeError(f"There's no pack called {pack}.")
    return folder


def _set_manifest_name(folder: Path, name):
    info = _manifest(folder)
    if info or (folder / MANIFEST).exists():
        info["name"] = name
        (folder / MANIFEST).write_text(json.dumps(info, indent=2, ensure_ascii=False), encoding="utf-8")


def rename_pack(pack, new_name):
    """Returns the new pack name. A pack.json keeps up, so exporting and importing again keeps the name."""
    folder, new = _pack_dir(pack), clean_name(new_name)
    if new == folder.name:
        return new
    target = _dir() / new
    if target.exists() and not target.samefile(folder):   # samefile: a case-only rename on Windows or a Mac
        raise RuntimeError(f"There's already a pack called {new}.")
    folder.rename(target)
    _set_manifest_name(target, new)
    return new


def move(theme_id, pack=""):
    """Move a theme into another pack ("" = ungrouped). Returns its new id."""
    src = _file(theme_id)
    if not src.is_file():
        raise RuntimeError(f"There's no theme called {theme_id}.")
    new_id = clean_id(f"{clean_name(pack)}/{src.stem}" if (pack or "").strip() else src.stem)
    dest = _file(new_id)
    if dest == src:
        return new_id
    if dest.exists():
        raise RuntimeError(f"{clean_name(pack) if pack else 'Ungrouped'} already has a theme called {src.stem}.")
    dest.parent.mkdir(parents=True, exist_ok=True)
    src.rename(dest)
    _drop_if_empty(src.parent)
    return new_id


def delete_pack(pack):
    shutil.rmtree(_pack_dir(pack))
    return list_themes()


def export_pack(pack, dest_dir):
    """Write the pack as a .zip into dest_dir (themes and a pack.json), named after it. Returns its path."""
    folder = _pack_dir(pack)
    dest_dir = Path(dest_dir)
    dest_dir.mkdir(parents=True, exist_ok=True)
    out, n = dest_dir / f"{folder.name}.zip", 2
    while out.exists():
        out, n = dest_dir / f"{folder.name} ({n}).zip", n + 1
    info = {**_manifest(folder), "name": folder.name}
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for f in sorted(folder.glob("*.css")):
            z.write(f, f.name)
        z.writestr(MANIFEST, json.dumps(info, indent=2, ensure_ascii=False))
    return out


def backup_files():
    """(file, path inside the backup under app/css-themes/) for every theme and pack manifest."""
    root = _dir()
    return [(f, f.relative_to(root).as_posix()) for f in sorted(root.rglob("*"))
            if f.is_file() and len(f.relative_to(root).parts) <= 2
            and (f.suffix.lower() == ".css" or (f.name == MANIFEST and f.parent != root))]


def restore_file(rel, data):
    """Put back one file from a backup (rel as backup_files() named it)."""
    if rel.lower().endswith(".css"):
        target = _file(rel)
    elif Path(rel).name == MANIFEST and len(Path(rel).parts) == 2:
        target = _dir() / clean_name(Path(rel).parts[0]) / MANIFEST
    else:
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(data)
