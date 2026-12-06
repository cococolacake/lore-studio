# Lore and maps

## Lore vault

- **Pages in a tree**, like LegendKeeper or a wiki. A page can have subpages.
- **Block editor** with live preview and `[[Page name]]` link autocomplete. Drag blocks to reorder them, drop a **picture** in, put blocks side by side with **columns**, or switch **Edit as** to Markdown to type the page as plain text.
- **GM-only secrets**: click a block's handle and pick **Make it GM only** (a GM-only picture stays out of the player book too), and Ctrl+Shift+G does the same for just the words you select. In Markdown that's a `:::gm` block. You can also mark a whole page *GM only*. The eye button previews what players would see.
- **Automatic links**: the first mention of a page's name, an alias, or a character's first name becomes a link while you read. Your files aren't changed.
- **Mentioned in**: every page lists the pages and session recaps that mention it.
- **Tags**: tag pages and sessions, click a tag to see everything with it, or search `#character`. New pages inherit their parent's main tag. The AI can suggest tags for pages and for sessions (from their recap or plan); nothing is added until you approve it.
- **Search** across pages and session recaps.
- **Header images**: give any page a banner (choose a file, paste one, drop one in, or use a link) and drag it to choose which part shows. Images are copied into the campaign folder, and LegendKeeper banners are downloaded on import.

How pages are stored is on [Your campaign folder](Your-campaign-folder).

## GM vault

Your side of the campaign: **NPCs** (look, voice, persona, wants, secret), **places** (look, who's here, secret), **factions** (wants, leader, secret), **items** and **shops** (an owner and a stock list with prices and how many are left). They're lore pages in a **GM Vault** folder that players never see, and that the player lore book never includes.

- **Drop them into session plans**: the plan editor has a GM vault shelf. Drag an entry into a scene, or click it. The plan shows its card, and so does live mode.
- **Change an NPC for one session**: type over a line of their card in the plan (a disguise, a new want). The vault stays as it was, earlier sessions keep what they had, and the next session you add them to starts from your latest change.
- **Shops sell**: in live mode each item has a **Sell** button. The shop remembers what's gone and notes the sale. With **Restocks between visits** on, it's full again next session. With Foundry connected, Sell asks who is buying: the item goes on that character's sheet (or the party's group sheet) and the price comes off their coins. Foundry uses an item of the same name from your world or a compendium, and makes a plain one if there isn't one.
- **Linked to a player page**: an entry can be about a lore page. That page then shows a GM-only **From the vault** panel, and nothing is written on the page itself.
- **Draft** asks the AI to fill in the empty fields from your lore. You check them before saving.

## Maps

- Upload a map image and drop **pins** on it. A pin can open a lore page, open another map (a region inside the world map), or both. GM-only pins stay hidden in the player view.
- Pin a **shop from the GM vault** and its pin shows what it sells and which sessions the party visited it in.
- **Generate** lists free map makers that run in your browser. Make a map there, save it as a picture, and drop the file onto the Maps page.
- Pan and zoom with the mouse; every page lists the maps it's pinned on. LegendKeeper maps and pins come across on import.

## Connection graph

- Every page (and session) as a dot, with a line wherever one mentions another. Colours follow tags; hide tags, highlight names, drag dots, click to open.
- **Link by tags** (on by default, switch it off in the side panel): each shared tag becomes a small ring joined by dashed lines to every page and session that has it. Click a ring to list them.
- **Relationships** show as coloured curves (see below), with their own legend.
- **Around this page**: the graph button on a lore page opens the graph showing only what's within one or two steps of it.
- **As of session N**: only the sessions up to then and the pages their recaps mention, so you can see what the party knew by that point.
- **Dots stay where you drag them.** Double-click a dot to let it move again, or use the ✕ button to free them all.
- **Look**: dot size by number of links or all equal, names always / automatically / on hover, shapes by kind (places ◆, groups ▲, sessions ■), and sliders for spacing and how tightly tags pull their pages together. Click a tag's dot in the legend to pick its colour.
- **Save as a picture**: the download button saves a PNG in the campaign's `exports` folder.

## Relationships

On a lore page, the **Relationships** card lists who the page is tied to and how: ally, friend, family, romance, rival, enemy, member of, serves, owes, or just linked. Click **+** to add one. It's saved on that page (as `relations: ["rival: Jane Roe"]` in its frontmatter, so it works in Obsidian too) and shows on both pages, reading the right way round from each ("Serves" on one, "Served by" on the other).

## Import from LegendKeeper

Export your LegendKeeper project as JSON and import it. Pages keep their tree, order, tags and banners; secret blocks become GM-only blocks; the Campaign Log becomes sessions; maps keep their pins; calendars and timelines are kept for later. Pages are tagged automatically from where they sit (Characters → `#character`, a region's places → `#location #westmarch`).
