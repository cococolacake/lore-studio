# Foundry

## The bridge module

A small Foundry module (v13–v14) that Lore Studio installs for you (**Settings → Foundry**). To install it from inside Foundry instead, go to **Add-on Modules → Install Module** and paste this manifest URL:

```
https://github.com/cococolacake/lore-studio/releases/latest/download/module.json
```

- While you play, rolls, chat, combat turns and scene changes are logged to the session, and they're used when drafting the recap.
- **Send to Foundry** turns a lore page or a player recap into a journal entry (GM-only blocks removed when players can see it).
- Monsters, encounters and player characters work with Foundry too. See [Monsters and the party](Monsters-and-the-party).

## From live mode

Roll Foundry's tables, look up monsters' stat blocks and drop their tokens on the scene, move the players to another scene, and play or stop music. Write `{actor:Goblin}`, `{table:Wild Magic}`, `{scene:The Cellar}`, `{sound:Rain}` or `{handout:Wanted poster}` in a plan, and they become one-click links while you run it.

### Cues

A **Foundry cue** block in a plan does several things with one click in live mode: move the players to a scene, play or stop a playlist or a track, roll a table, place tokens. Add steps by picking from what your Foundry world has. A cue keeps working after you rename a scene or a playlist in Foundry. If something it points at was deleted, the rest of the cue still runs, and the plan shows which step needs a replacement. While Foundry isn't connected, cues are greyed out.

### Music

The **Sounds** tab lists your Foundry playlists and their tracks.

- **Now playing.** Whatever the players hear shows at the top of the Foundry panel, on every tab, with previous, pause, next and stop buttons and a volume slider. Pausing a track and playing it again picks up where it left off.
- **Preview.** The headphones button next to a track plays it for you only, so you can check it before the players hear it. It plays in Lore Studio with a progress bar you can drag. If Lore Studio can't reach the file, it plays in your Foundry tab instead, still only for you.
- **Play mode.** Each playlist has a menu for how it plays: in order, shuffle, soundboard (tracks play only when you pick them) or all at once.

These need version 0.12.0 or newer of the Lore Studio Bridge module. Update it in Foundry, or reinstall it from Settings → Foundry.

## Crafting recipes (Fabricate)

With the [Fabricate](https://foundryvtt.com/packages/fabricate) module, Lore Studio can send a whole page of crafting recipes to Foundry at once. It needs version 0.17.0 or newer of the Lore Studio Bridge module.

In a lore page's editor, set **Kind of page** to **Crafting recipes** (it saves as `type: recipes` in the page's header). The editor then shows a form: one card per recipe with its Makes, Needs, Tools, Check and description, and buttons to add, duplicate, move and delete recipes. Name boxes suggest names from your other recipes, and from Foundry's items while Foundry is connected. Once the page has been sent to Fabricate, **Check** lists that crafting system's difficulty tiers.

Switch **Edit as** to **Markdown** to write the page by hand. Each recipe starts with a `##` heading:

```markdown
---
title: Basic Alchemy
type: recipes
---
## Potion of Healing
Makes: 1 Potion of Healing
Needs: 2 Healing Herb, 1 Empty Vial, 25 gp
Tools: Alchemist's Supplies
Check: Moderate

A red potion that John Doe the human fighter swears by.
```

- **Makes** and **Needs** are lists separated by commas, each a number and a name. Leave the number out for 1.
- A name with a comma in it is written with `\,`, like `1 Salt\, Coarse`. The form does this for you.
- A **Needs** entry named after a currency unit (`gp`, `sp`...) is a coin cost. It uses the units set up in Fabricate under Rules & Resources, and the crafting system needs its Currency option on.
- **Tools** and **Check** are optional. In Fabricate the check's skill and roll belong to the crafting system, so **Check** names one of the system's difficulty tiers.
- Any other text under a recipe is its description.
- Saving from the form writes every recipe in this layout, so `makes: 3x Torch` becomes `Makes: 3 Torch`.

Click **Send to Fabricate** on the page and pick a crafting system (it's remembered for that page). Lore Studio looks for an item with each name, first in the world and then in your compendiums, and shows what it found:

- Names already in the crafting system, or with only one match, are picked for you.
- With several matches, pick one. **Search for another item** finds items with a different name.
- **Create a new item** makes a plain item with that name in an Item folder called **Lore Studio**.

Lore Studio remembers your picks, so the next send of that page only asks you to confirm. Sending again updates the recipes in Fabricate instead of adding copies. Renaming a recipe's heading makes a new recipe, so delete the old one in Fabricate.

## Downloading music

**Settings → Foundry → Music** downloads YouTube links as mp3s, ready to add to a Foundry playlist. Paste one link per line and click **Download**. Links that don't work stay in the box so you can fix them and try again.

- The files go in **Save mp3s in**. Pick a folder inside Foundry's Data folder (by default `Data/assets/Music`) so Foundry can play them.
- Tick the playlist box to download a whole YouTube playlist into a folder named after it. Otherwise only the one video is downloaded.
- It needs two free tools. **yt-dlp** does the downloading, and Lore Studio can install it for you. **ffmpeg** makes the mp3s: on Windows, open PowerShell and run `winget install Gyan.FFmpeg`; on Linux, install it with your package manager.
- Only download music you're allowed to use.

## Scenery

The bridge also runs your scenery, with or without Lore Studio open. Put scenery scenes in a scene folder called **Static Scenery** (you can change the name in Module Settings). Each part can be switched off in Module Settings.

- **Fit to 1920×1080.** Scenery scenes are sized to 1920×1080 with no grid, and the background fills the screen with the edges cropped. Your image files aren't changed.
- **Time of day.** Name the images like `canyon_dawn.webp`, `canyon_day.webp`, `canyon_dusk.webp` and `canyon_night.webp`, in the same folder, and set the scene to any one of them. The background follows Calendaria's clock and its sunrise and sunset, and crossfades on every screen when it changes. You don't need all four: a missing dawn or dusk uses day, and a missing night uses dusk, then day.
- **Time-of-day sounds.** Sounds named the same way (`forest_day.ogg`, `forest_night.ogg`) switch too: ambient sounds placed on the scene, and playlist sounds that are playing.
- **Scenery sounds.** In Module Settings → **Scenery sounds**, list your sounds (Rain, Forest, Wind...), then choose which one plays for each kind of weather and which one loops on each scene. They fade in and out for everyone and follow each player's Ambient volume.
- **Weather.** With FXMaster, Calendaria's weather plays on scenery scenes: rain, storms, snow, hail, fog, clouds and embers, plus sandstorms with FXMaster+. **Weather strength** sets how strong they are (40% by default). Turn on **Weather effects on every scene** to get it on battle maps too.
- **Scenery mode.** On scenery scenes, players see just the picture: no scene controls or token HUD, and the view stays fitted to their screen.
- **From Lore Studio.** The map button on a lore page shows the players that place, crossfading into it. Lore Studio picks the scene named like the page, or asks which one and remembers it. Scenery scenes in live mode crossfade the same way.
- **In recaps.** The session log notes where the party was, the time of day and the weather, so recaps can say where things happened.
