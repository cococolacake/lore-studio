"""Claude jobs for a session: the GM recap, the player recap, and loose threads.

Everything Claude writes is a draft (recap.draft.json) until the GM accepts it.
"""
import re
import time

from . import claude, notify
from .util import Task, read_json

GM_MAX = 20000            # output token ceilings: generous, so long sessions are never cut short
PLAYER_MAX = 12000
LORE_BUDGET = 45000        # characters of lore pages sent along with a transcript
PAGE_LIMIT = 2500
KINDS = ["hook", "question", "promise", "debt", "clue", "item", "other"]


def strip_gm(md):
    """Markdown without its :::gm blocks. A block inside one (a callout, say) has its own closing line, so fences are counted."""
    out, depth = [], 0
    for ln in (md or "").split("\n"):
        if depth:
            depth += 1 if re.match(r"^:::[ \t]*\w", ln) else -1 if re.match(r"^:::[ \t]*$", ln) else 0
        elif re.match(r"^:::[ \t]*gm\b", ln):
            depth = 1
        else:
            out.append(ln)
    return "\n".join(out)


def _cut(text, n):
    text = (text or "").strip()
    return text if len(text) <= n else text[:n].rsplit(" ", 1)[0] + " …"


def relevant_pages(camp, transcript, player_safe):
    """Lore pages the transcript mentions, most-mentioned first, within the budget."""
    names = camp.link_names()
    if not names or not transcript:
        return []
    by_name = dict(names)
    rx = re.compile(r"(?<![\w])(" + "|".join(re.escape(n) for n, _ in names) + r")(?![\w])", re.I)
    lower = {n.lower(): pid for n, pid in names}
    hits = {}
    for m in rx.finditer(transcript):
        pid = by_name.get(m.group(1)) or lower.get(m.group(1).lower())
        if pid:
            hits[pid] = hits.get(pid, 0) + 1
    out, used = [], 0
    pages = {p["id"]: p for p in camp.pages()}
    for pid, _ in sorted(hits.items(), key=lambda kv: -kv[1]):
        p = pages.get(pid)
        if not p or (player_safe and p["visibility"] == "gm"):
            continue
        body = strip_gm(p["body"]) if player_safe else p["body"]
        body = _cut(re.sub(r"\{\{\w+\}\}", "", body), PAGE_LIMIT)
        if used + len(body) > LORE_BUDGET:
            break
        used += len(body)
        out.append((p["title"], body))
    return out


def _previous(camp, sid):
    sessions = [s for s in camp.sessions() if isinstance(s["number"], int)]
    me = next((s for s in sessions if s["id"] == sid), None)
    if not me:
        return None
    earlier = [s for s in sessions if s["number"] < me["number"] and s["status"] == "recapped"]
    return earlier[-1] if earlier else None


def primer(camp, player_safe):
    info = camp.info
    landing = ""
    try:
        landing = camp.read_page("index")["body"]
    except Exception:
        pass
    party = info.get("party") or []
    party_lines = "\n".join(f"- {p.get('character') or '?'}" + (f" (played by {p['player']})" if p.get("player") else "")
                            + (f", speaker label “{p['speaker']}”" if p.get("speaker") else "") for p in party) or "- (not filled in yet)"
    style = (info.get("recap_style") or "").strip()
    spell = camp.spellings()
    spell_text = ", ".join(f"{right} (not {wrong})" for wrong, right in spell.items())
    today = ""
    try:
        from . import worldcal
        cal = worldcal.read(camp)
        if cal:
            months = ", ".join(m["name"] for m in cal["months"])
            today = (f"## The in-world calendar\nToday in the world: {worldcal.today_text(cal)}. "
                     f"Months: {months}. Weekdays: {', '.join(cal['weekdays'])}.\n\n")
    except Exception:
        pass
    try:
        from . import clocks
        ct = clocks.prompt_text(camp, player_safe)
        if ct:
            today += f"## Progress clocks (what factions and threats are doing off-screen; filled/total)\n{ct}\n\n"
    except Exception:
        pass
    return (f"You are helping the game master of the tabletop campaign “{camp.name}”.\n\n"
            f"## The setting, from the campaign's landing page\n{_cut(strip_gm(landing) if player_safe else landing, 4000)}\n\n"
            f"## The party\n{party_lines}\n\n"
            + today
            + (f"## The GM's style notes for recaps\n{style}\n\n" if style else "")
            + (f"## Correct spellings of names the transcriber gets wrong\n{spell_text}\n\n" if spell_text else "")
            + "## About the transcripts you'll get\n"
              "They are made automatically from the session recording. Names of people and places are often misheard: "
              "always use the spelling from the lore pages. Speaker labels are players or the GM (the GM voices every NPC); "
              "refer to the characters, not the players. Ignore out-of-game chatter, rules lookups and snack breaks.")


FOUNDRY_HEAD = ("From Foundry VTT (rolls, chat, combat, and scene lines saying where the party was with the time of day and "
                "weather; times are recording times when known):\n")


def _fit_notes(own, flog, budget):
    """Session notes and the Foundry log cut to `budget` characters. The GM's own notes come first. The Foundry log
    loses combat-turn lines, then rolls, then every other line, so it still covers the whole session."""
    own = _cut(own, int(budget * 0.6)) if flog else _cut(own, budget)
    left = budget - len(own) - len(FOUNDRY_HEAD) - 2
    if not flog or left < 300:
        return own
    lines = flog.splitlines()
    for noise in ("] Combat round ", " rolled "):
        if len("\n".join(lines)) <= left:
            break
        lines = [ln for ln in lines if noise not in ln] or lines
    while len("\n".join(lines)) > left and len(lines) > 1:
        lines = lines[::2]
    text = "\n".join(lines)[:left]
    return (own + "\n\n" if own else "") + FOUNDRY_HEAD + text


def _lore_block(pages):
    if not pages:
        return "(No lore pages matched names in this transcript.)"
    return "\n\n".join(f"### {t}\n{b}" for t, b in pages)


def _session_header(camp, sid):
    s = next(x for x in camp.sessions() if x["id"] == sid)
    return s, f"Session {s['number']}: {s['title']}"


def build_inputs(camp, sid):
    transcript = camp.transcript_text(sid)
    if not transcript:
        raise claude.ClaudeError("This session has no transcript yet.")
    s, head = _session_header(camp, sid)
    prev = _previous(camp, sid)
    prev_recap = prev_player = ""
    if prev:
        try:
            prev_recap = camp.read_session(prev["id"])["recap"]
        except Exception:
            prev_recap = ""
        try:
            prev_player = camp.player_recap(prev["id"]) or ""
        except Exception:
            prev_player = ""
    notes = (camp.read_session(sid).get("claude_notes") or "").strip()
    live = camp.live_notes_text(sid)
    from . import foundry
    flog = foundry.log_text(camp, sid)
    if live:
        notes = (notes + "\n\n" if notes else "") + live
    own_notes = notes
    if flog:
        notes = (notes + "\n\n" if notes else "") + FOUNDRY_HEAD + flog
    chapters = camp.read_recording(sid).get("chapters") or []
    chapter_text = "\n".join(f"- {c.get('time', '')} {c.get('name', '')}" for c in chapters)
    return {"session": s, "head": head, "transcript": transcript, "prev": prev, "prev_recap": prev_recap, "prev_player": prev_player,
            "chapters": chapter_text, "notes": notes, "own_notes": own_notes, "foundry_log": flog, "gm_pages": relevant_pages(camp, transcript, False),
            "player_pages": relevant_pages(camp, transcript, True)}


def estimate(camp, sid):
    inp = build_inputs(camp, sid)
    t = claude.estimate_tokens(inp["transcript"])
    lore = claude.estimate_tokens(_lore_block(inp["gm_pages"]))
    prim = claude.estimate_tokens(primer(camp, False))
    total_in = 3 * (t + prim) + lore + claude.estimate_tokens(_lore_block(inp["player_pages"])) + claude.estimate_tokens(inp["prev_recap"]) * 2
    model = claude.current_model()
    out_tokens = 14000     # what a long, detailed session typically needs for the three replies
    res = {"transcript_tokens": t, "input_tokens": total_in, "output_tokens": out_tokens, "calls": 3,
           "lore_pages": len(inp["gm_pages"]), "model": model, "cost": claude.cost(model, total_in, out_tokens),
           "local": claude.is_local()}
    if claude.is_local():
        ctx = claude.local_context()
        room = ctx - claude.local_max_out() - prim - 1500
        parts = 0 if t <= room * 0.6 else -(-t // max(1, ctx - claude.local_max_out() - 1500))
        res.update({"context": ctx, "condense_parts": parts, "calls": 3 + parts,
                    "output_tokens": claude.local_max_out() * (3 + parts)})
    return res


GM_TASK = """Write the GM's recap of {head}.

Markdown, in this shape:
## Summary
One paragraph: what the session was about and where it ended.
## What happened
Chronological paragraphs. End each paragraph with a time marker in the form {{t:HH:MM:SS}} giving when that part starts in the transcript.
## People met
Bullet list: each NPC who appeared, one line on what they did or revealed.
## Places
Bullet list of places visited or discussed.
## Loot, rewards and costs
Bullet list (skip the section if there were none).
## For the GM
Bullets: secrets or lore the session touched, promises made, things the players seemed curious about.

Be accurate and specific. Only report what the transcript supports; when unsure, say so briefly. Use names exactly as the lore pages spell them."""

PLAYER_TASK = """Write the recap of {head} that the players will read before next session.

- Tell what happened in order, in past tense, about the characters: where they went, who they met, what they learned, \
what they decided, the fights and how they ended, and where the session left off.
- Be specific. Name the people, places and things involved, and say which character did what. A short line someone \
really said at the table is better than a description of the mood.
- Only report what the transcript supports. Don't add feelings, motives or meanings nobody voiced.
- Write plainly and concretely. No stock phrases ("a brief respite", "the weight of", "little did they know"), and no \
summing-up moral at the end.
- {voice}
- Nothing the characters didn't see or learn, no GM-only information, no rules talk, no time markers.
- Use names exactly as the lore pages spell them.
- Output only the recap in Markdown."""

VOICE_PREV = "Match the voice, format and rough length of the previous player recap below (including an opening line if it has one), but tell this session's events, not its."
VOICE_NONE = "Write a few paragraphs, as long as the session needs (often 300 to 600 words), unless the GM's style notes say otherwise."

THREADS_TASK = """Find the loose threads in {head}: hooks the party hasn't followed up, open questions, promises made by or to the party, debts, clues not yet understood, notable items not yet used.

Existing threads (id: title) so you can mark progress instead of duplicating them:
{existing}

Call record_threads once. Keep titles short (under 10 words) and details to one or two sentences. Only include things a GM would want to remember next session."""

THREADS_TOOL = {
    "name": "record_threads",
    "description": "Record new, progressed and resolved loose threads from this session.",
    "input_schema": {
        "type": "object",
        "properties": {
            "new": {"type": "array", "items": {"type": "object", "properties": {
                "title": {"type": "string"}, "detail": {"type": "string"},
                "kind": {"type": "string", "enum": KINDS},
                "t": {"type": "string", "description": "HH:MM:SS where it comes up in the transcript"}},
                "required": ["title", "detail", "kind"]}},
            "progressed": {"type": "array", "items": {"type": "object", "properties": {
                "id": {"type": "string"}, "note": {"type": "string"}}, "required": ["id", "note"]}},
            "resolved": {"type": "array", "items": {"type": "object", "properties": {
                "id": {"type": "string"}, "note": {"type": "string"}}, "required": ["id", "note"]}},
        },
        "required": ["new", "progressed", "resolved"],
    },
}


def _context_message(inp, pages, task_text, include_prev):
    """include_prev: True for the previous GM recap (for continuity), "player" for the previous player recap (as a
    voice to match; never the GM one, which can hold GM-only notes), or False."""
    parts = [f"<lore note=\"background reference, not events of this session\">\n{_lore_block(pages)}\n</lore>"]
    if include_prev == "player":
        if inp.get("prev_player"):
            prev = inp["prev_player"].strip()
            if claude.is_local() and len(prev) > 3000:      # the opening shows the voice best; keep small models focused
                prev = prev[:3000].rsplit(" ", 1)[0] + "…"
            parts.append(f"<previous_player_recap session=\"{inp['prev']['number']}\" note=\"an example of the voice and "
                         f"format to match; its events are from the last session, so do not retell them\">\n{prev}\n"
                         "</previous_player_recap>")
    elif include_prev and inp["prev_recap"]:
        prev = inp["prev_recap"]
        if claude.is_local():
            # Smaller models tend to retell the previous recap as if it were this session: give them only how it ended.
            tail = prev.strip()[-1500:]
            prev = ("…" + tail[tail.find(" ") + 1:]) if len(prev.strip()) > 1500 else prev.strip()
            parts.append(f"<previous_session_ending session=\"{inp['prev']['number']}\" note=\"only so you know where this "
                         f"session starts; do not retell it\">\n{prev}\n</previous_session_ending>")
        else:
            parts.append(f"<previous_recap session=\"{inp['prev']['number']}\">\n{_cut(prev, 7000)}\n</previous_recap>")
    if inp["chapters"]:
        parts.append(f"<scene_markers>\n{inp['chapters']}\n</scene_markers>")
    if inp.get("notes"):
        parts.append("<gm_notes>\nThe GM's own notes about this session. Treat them as true, and include what they describe "
                     "(for example, events from before the recording started) in their proper place in the story.\n"
                     f"{inp['notes']}\n</gm_notes>")
    parts.append(f"<transcript>\n{inp['transcript']}\n</transcript>")
    parts.append("Ground rule: everything you say happened this session must come from the transcript (or the GM's notes). "
                 "The lore pages and the previous recap are background only, so never describe their events as happening "
                 "in this session.")
    parts.append(task_text)
    return [{"role": "user", "content": "\n\n".join(parts)}]


CONDENSE_TASK = """Below is part {n} of {total} of a transcript of a tabletop RPG session ({head}). Lines start with \
[HH:MM:SS] recording times and the speaker.

Write detailed notes of this part, in order, so someone who never sees the transcript can write the session recap: \
every scene, decision, fight, roll that mattered, clue, NPC and promise, with names spelled as written and the [HH:MM:SS] \
time where each thing happens. Keep memorable lines word for word in quotes. Leave out table talk that isn't the game. \
Plain bullet points, nothing else.

<transcript part="{n}">
{chunk}
</transcript>"""


def fit_local(task, camp, inp, opener=None):
    """Make the inputs fit a local model's context window: fewer lore pages, a shorter previous recap, and,
    when the transcript is still too long, condensed notes made part by part."""
    ctx = claude.local_context()
    out = claude.local_max_out()

    cpt = 2.88                                    # characters per token: generous, since local tokenizers vary

    def est(t):
        return int(len(t or "") / cpt) + 1

    def trim(pages, budget):
        kept, used = [], 0
        for t, b in pages:
            n = est(t + b) + 4
            if used + n > budget:
                break
            kept.append((t, b))
            used += n
        return kept

    all_gm, all_player = inp["gm_pages"], inp["player_pages"]
    inp["prev_recap"] = _cut(inp["prev_recap"], int(ctx * 0.08 * 3.6))
    inp["prev_player"] = _cut(inp.get("prev_player") or "", int(ctx * 0.08 * 3.6))

    all_notes = inp.get("notes") or ""
    tight = {"on": False}

    def room_left():
        """Trim the lore pages and notes to fit, then how many tokens are left for the transcript."""
        share = 10 if tight["on"] else 5
        inp["gm_pages"] = trim(all_gm, ctx // share)
        inp["player_pages"] = trim(all_player, ctx // share)
        inp["notes"] = all_notes
        if est(all_notes) > ctx * 0.12:           # a long Foundry log mustn't crowd out the transcript
            inp["notes"] = _fit_notes(inp.get("own_notes") or "", inp.get("foundry_log") or "", int(ctx * 0.12 * cpt))
        fixed = (est(primer(camp, False)) + est(_lore_block(inp["gm_pages"])) + est(inp["prev_recap"])
                 + est(inp.get("notes") or "") + est(inp.get("chapters") or "") + 1500)
        return ctx - out - fixed

    room = room_left()
    text = inp["transcript"]
    if est(text) <= room:
        return inp
    measured = claude.measured_chars_per_token(text) if opener is None else None
    if measured:                                  # Ollama counted a sample: trust it, with a 10% margin
        cpt = measured / 1.1
        room = room_left()
        if est(text) <= room:
            task.log("The whole transcript fits your local model's context, so it's read in one go.")
            return inp
    if room < ctx * 0.15:                         # still cramped: give the transcript more and the lore less
        tight["on"] = True
        room = room_left()
    if room < 2000:
        raise claude.ClaudeError(f"Your local model's context ({ctx:,} tokens) is too small for this session's lore and notes. "
                                 "Raise the context size in Settings → AI (and in your model server), or use a model with a bigger window.")
    for _round in range(3):                       # condense, and condense the notes again if they're still too long
        chunk_chars = int((ctx - out - 1500) * cpt)
        lines, chunks, cur = text.splitlines(), [], ""
        for line in lines:
            if cur and len(cur) + len(line) + 1 > chunk_chars:
                chunks.append(cur)
                cur = ""
            cur += line[:chunk_chars] + "\n"
        if cur.strip():
            chunks.append(cur)
        notes = []
        for i, chunk in enumerate(chunks, 1):
            task.log(f"Condensing the transcript for your local model: part {i} of {len(chunks)}…")
            resp = claude.message(claude.current_model(), ["You take careful, complete notes of tabletop RPG sessions."],
                                  [{"role": "user", "content": CONDENSE_TASK.format(n=i, total=len(chunks), head=inp["head"], chunk=chunk)}],
                                  max_tokens=out, opener=opener)
            notes.append(claude.text_of(resp))
            if resp.get("input_cut"):
                task.log("Warning: the local server cut part of this chunk. Its context is smaller than the setting in Settings → AI.")
        text = "\n".join(notes)
        if est(text) <= room:
            break
    inp["transcript"] = ("(The full transcript was too long for the model's context, so these are detailed notes of it, "
                         "made in parts. Times are recording times.)\n\n" + _cut(text, int(room * cpt)))
    return inp


def run_draft(task, camp, sid, parts=("gm", "player", "threads"), opener=None):
    for attempt in range(3):
        try:
            return _run_draft(task, camp, sid, parts, opener)
        except claude.ContextShrunk as e:
            if attempt == 2:
                raise
            task.log(str(e) + " Fitting the session to that size and trying again…")


def _run_draft(task, camp, sid, parts, opener):
    model = claude.current_model()
    inp = build_inputs(camp, sid)
    if claude.is_local():
        inp = fit_local(task, camp, inp, opener)
    head = inp["head"]
    draft = camp.read_draft(sid) or {}
    redo = bool(draft) and set(parts) != {"gm", "player", "threads"}
    draft.update({"created": time.strftime("%Y-%m-%d %H:%M"), "model": model})
    usage = list(draft.get("usage") or []) if redo else []
    steps = [p for p in ("gm", "player", "threads") if p in parts]
    for i, part in enumerate(steps):
        task.progress = {"stage": part, "done": i, "total": len(steps)}
        if part == "gm":
            task.log("Writing the GM recap…")
            resp = claude.message(model, [{"text": primer(camp, False), "cache": True}],
                                  _context_message(inp, inp["gm_pages"], GM_TASK.format(head=head), True), max_tokens=GM_MAX, opener=opener)
            draft["gm"] = claude.text_of(resp)
        elif part == "player":
            task.log("Writing the player recap…")
            resp = claude.message(model, [{"text": primer(camp, True), "cache": True}],
                                  _context_message(inp, inp["player_pages"], PLAYER_TASK.format(head=head, voice=VOICE_PREV if inp.get("prev_player") else VOICE_NONE),
                                                   "player"), max_tokens=PLAYER_MAX, opener=opener)
            draft["player"] = claude.text_of(resp)
        else:
            task.log("Looking for loose threads…")
            open_threads = [t for t in camp.threads() if t["status"] in ("open", "proposed")]
            existing = "\n".join(f"{t['id']}: {t['title']}" for t in open_threads) or "(none yet)"
            resp = claude.message(model, [{"text": primer(camp, False), "cache": True}],
                                  _context_message(inp, inp["gm_pages"], THREADS_TASK.format(head=head, existing=existing), False),
                                  max_tokens=3000, tools=[THREADS_TOOL], tool_choice={"type": "tool", "name": "record_threads"}, opener=opener)
            found = claude.tool_input(resp, "record_threads") or {}
            draft["threads"] = apply_threads(camp, sid, found)
            camp.update_session(sid, {"threads_scanned": time.strftime("%Y-%m-%d")})
        if resp.get("input_cut"):
            warn = ("Your local server cut part of the input for the " + part + " part, so it may describe the wrong things. "
                    "Lower the context size in Settings → AI to what your server really uses, or raise the server's context.")
            task.log(warn)
            draft["warnings"] = sorted(set(draft.get("warnings") or []) | {warn})
        cut = set(draft.get("truncated") or [])
        if resp.get("stop_reason") == "max_tokens":
            cut.add(part)
            task.log(f"The {part} part hit the length limit and was cut short.")
        else:
            cut.discard(part)
        draft["truncated"] = sorted(cut)
        usage.append(claude.usage_of(resp))
        camp.write_draft(sid, {**draft, "usage": usage, "cost": claude.cost_of_usage(model, usage)})
    task.progress = {"stage": "done", "done": len(steps), "total": len(steps)}
    task.log("Done. Review the draft on the session's Recap tab.")
    notify.toast("Recap draft ready", head)
    return {"session": sid, "usage": usage}


def apply_threads(camp, sid, found):
    """New threads arrive as 'proposed'; progress and resolutions are suggestions the GM accepts."""
    ids = {t["id"] for t in camp.threads()}
    added = 0
    for n in found.get("new") or []:
        if n.get("title"):
            camp.add_thread(n["title"], n.get("detail", ""), n.get("kind") if n.get("kind") in KINDS else "other",
                            status="proposed", session=sid, t=n.get("t"))
            added += 1
    threads = camp.threads()
    suggested = 0
    for kind in ("progressed", "resolved"):
        for item in found.get(kind) or []:
            if item.get("id") in ids:
                for th in threads:
                    if th["id"] == item["id"]:
                        th["suggestion"] = {"type": "resolve" if kind == "resolved" else "progress",
                                            "note": item.get("note", ""), "session": sid}
                        suggested += 1
    camp.save_threads(threads)
    return {"new": added, "suggestions": suggested}


# ---- finding threads in recaps that were never checked ------------------------------------------

SCAN_TASK = """Here is the GM's recap of {head}. Find its loose threads: hooks the party hasn't followed up, open questions, \
promises made by or to the party, debts, clues not yet understood, notable items not yet used.

The campaign's threads so far (id [status]: title). If this session moves one forward or settles it, put it under \
progressed or resolved with its id instead of adding it again:
{existing}

<recap>
{recap}
</recap>

Call record_threads once. Keep titles short (under 10 words) and details to one or two sentences. Only include things a \
GM would want to remember. Base everything on this recap; the lore is background."""


def scan_candidates(camp, only_new=True):
    """Sessions with a recap, oldest first; with only_new, those whose threads were never checked."""
    out = []
    for s in camp.sessions():
        info = read_json(camp.session_dir(s["id"]) / "session.json", {}) or {}
        recap = camp.read_session(s["id"])["recap"]
        if not recap.strip():
            continue
        if only_new and info.get("threads_scanned"):
            continue
        out.append({"id": s["id"], "number": s["number"], "title": s["title"], "scanned": info.get("threads_scanned")})
    return out


def _apply_scan(camp, sid, found):
    """Like apply_threads, but for the past: a thread that a later recap settles never needs reviewing."""
    added = apply_threads(camp, sid, {"new": found.get("new") or []})["new"]
    threads = camp.threads()
    by_id = {t["id"]: t for t in threads}
    updates = 0
    for kind in ("progressed", "resolved"):
        for item in found.get(kind) or []:
            th = by_id.get(item.get("id"))
            if not th or th["status"] in ("dismissed",):
                continue
            note = {"text": item.get("note", ""), "session": sid}
            if th["status"] == "proposed":                 # never reviewed: just record what happened to it
                th.setdefault("notes", []).append(note)
                if kind == "resolved":
                    th["status"] = "resolved"
                if sid not in th.get("sessions", []):
                    th.setdefault("sessions", []).append(sid)
            elif th["status"] == "open":                    # the GM's own threads: suggest, don't change
                th["suggestion"] = {"type": "resolve" if kind == "resolved" else "progress", "note": item.get("note", ""), "session": sid}
            updates += 1
    camp.save_threads(threads)
    return added, updates


def run_scan(task, camp, sids, opener=None):
    model = claude.current_model()
    total_new = total_upd = 0
    for i, sid in enumerate(sids):
        s = camp.read_session(sid)
        head = f"Session {s['number']}: {s['title']}"
        task.progress = {"stage": "scan", "done": i, "total": len(sids)}
        task.log(f"Reading {head}…")
        recap = s["recap"]
        pages = relevant_pages(camp, recap, False)
        if claude.is_local():
            budget, kept, used = claude.local_context() // 5, [], 0
            for t, b in pages:
                used += claude.estimate_tokens(t + b)
                if used > budget:
                    break
                kept.append((t, b))
            pages = kept
            recap = _cut(recap, int(claude.local_context() * 0.35 * 2.9))
        threads = [t for t in camp.threads() if t["status"] in ("open", "proposed", "resolved")]
        existing = "\n".join(f"{t['id']} [{t['status']}]: {t['title']}" for t in threads[-150:]) or "(none yet)"
        content = f"<lore>\n{_lore_block(pages)}\n</lore>\n\n" + SCAN_TASK.format(head=head, existing=existing, recap=recap)
        resp = claude.message(model, [{"text": primer(camp, False), "cache": True}], [{"role": "user", "content": content}],
                              max_tokens=3000, tools=[THREADS_TOOL], tool_choice={"type": "tool", "name": "record_threads"}, opener=opener)
        found = claude.tool_input(resp, "record_threads") or {}
        added, upd = _apply_scan(camp, sid, found)
        total_new += added
        total_upd += upd
        camp.update_session(sid, {"threads_scanned": time.strftime("%Y-%m-%d")})
        task.log(f"  {added} new, {upd} updated")
    task.progress = {"stage": "done", "done": len(sids), "total": len(sids)}
    task.log(f"Done: {total_new} new threads to review, {total_upd} updates.")
    notify.toast("Loose threads found", f"{total_new} new threads from {len(sids)} recap{'s' if len(sids) != 1 else ''}")
    return {"new": total_new, "updates": total_upd}


def start_scan(camp, sids):
    claude.ready()
    sids = [x["id"] for x in scan_candidates(camp, only_new=False) if x["id"] in set(sids or [])]
    if not sids:
        raise claude.ClaudeError("None of those sessions has a recap to read.")
    task = Task.spawn(f"Finding loose threads in {len(sids)} recap{'s' if len(sids) != 1 else ''}", run_scan, camp, sids)
    task.kind = "threads"
    return task.id


def start_draft(camp, sid, parts=("gm", "player", "threads")):
    claude.ready()
    parts = tuple(p for p in parts if p in ("gm", "player", "threads")) or ("gm", "player", "threads")
    if not camp.read_transcript(sid):
        raise claude.ClaudeError("This session has no transcript yet.")
    task = Task.spawn(f"Drafting the recap of session {camp.session_number(sid)}", run_draft, camp, sid, tuple(parts))
    task.kind = "recap"
    task.session = sid
    return task.id


def accept_draft(camp, sid, gm=None, player=None):
    """Save the (possibly edited) drafts as the session's recaps. The old recap is kept as recap.previous.md."""
    d = camp.session_dir(sid)
    draft = camp.read_draft(sid) or {}
    gm = draft.get("gm") if gm is None else gm
    player = draft.get("player") if player is None else player
    if gm:
        old = d / "recap.md"
        if old.exists():
            old.replace(d / "recap.previous.md")
        camp.write_session_text(sid, "recap", gm)
    if player:
        camp.write_player_recap(sid, player)
    camp.discard_draft(sid)
    return camp.read_session(sid)


SCENE_TASK = """Here is the GM's plan for the next session so far, in Lore Studio's plan format:

<plan>
{plan}
</plan>

{idea}

Write ONE new scene for this session that fits the plan, the lore and the open threads. Use exactly this format and nothing else:

## Scene title
:::read
Two to five sentences of read-aloud description.
Speaker: "A line of dialogue."
:::

GM notes: what the party can learn or do, as a short list. Under a bullet, an indented line starting with "> " is something an NPC might say.

:::note
**Secret.** One thing the players don't know yet.
:::

Use names exactly as the lore spells them. Keep it playable at the table: specific, short, no padding."""


def suggest_scene(camp, sid, idea="", opener=None):
    """Claude drafts one scene in plan format, using the plan so far, open threads and relevant lore."""
    model = claude.current_model()
    d = camp.session_dir(sid)
    plan = (d / "plan.md").read_text(encoding="utf-8") if (d / "plan.md").exists() else ""
    threads = [t for t in camp.threads() if t["status"] == "open"]
    thread_text = "\n".join(f"- {t['title']}: {t.get('detail', '')}" for t in threads[:25]) or "(none)"
    pages = relevant_pages(camp, plan + " " + idea, False)
    plan_cap = 20000
    if claude.is_local():                  # leave room in a small context window
        budget, kept, used = claude.local_context() // 4, [], 0
        for t, b in pages:
            used += claude.estimate_tokens(t + b)
            if used > budget:
                break
            kept.append((t, b))
        pages = kept
        plan_cap = min(plan_cap, int(claude.local_context() * 0.3 * 3.6))
    prev = _previous(camp, sid)
    prev_recap = camp.read_session(prev["id"])["recap"] if prev else ""
    content = (f"<lore>\n{_lore_block(pages)}\n</lore>\n\n"
               + (f"<previous_recap>\n{_cut(prev_recap, 5000)}\n</previous_recap>\n\n" if prev_recap else "")
               + f"<open_threads>\n{thread_text}\n</open_threads>\n\n"
               + SCENE_TASK.format(plan=_cut(plan, plan_cap) or "(empty)", idea=f"The GM's idea for the scene: {idea}" if idea.strip() else ""))
    resp = claude.message(model, [{"text": primer(camp, False), "cache": True}], [{"role": "user", "content": content}],
                          max_tokens=3000, opener=opener)
    text = claude.text_of(resp).strip()
    text = re.sub(r"^```\w*\n|\n```$", "", text)
    usage = claude.usage_of(resp)
    return {"text": text, "cost": claude.cost_of_usage(model, [usage]), "model": model}
