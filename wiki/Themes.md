# Themes

Everything here is in **Settings → Appearance**, and changes apply right away.

## Glass themes

- **Themes:** Default, Cool Glass, Warm Glass, Lilac and Heart Glass, in light and dark (Lilac is light only).
- **Glass effects:** Efficient (the default), Full or Off.
- Pick the font, and **Save as theme** keeps your mix.

## CSS themes

Drag a `.css` file anywhere onto **Settings → Appearance** (or click the drop zone to choose one), and it's installed and switched on. It's saved in Lore Studio's data folder, so updates never touch it, and it's included in backups. Switch between your CSS themes, turn them off or delete them in the same card. Picking one of the built-in themes turns the CSS theme off.

### Theme packs

A pack is a group of CSS themes, shown as one collapsible group with a colour swatch for each theme. Drop a `.zip` of `.css` files to install it as a pack named after the zip, or drop several `.css` files at once and give them a pack name. If the pack is already installed, **Update pack** replaces the themes that are in the zip and keeps the rest, and **Replace pack** removes the old pack first.

A zip can carry an optional `pack.json` to name the pack and set swatch colours:

```json
{ "name": "Sweets", "swatches": { "Blueberry": "#5B6CFF" } }
```

Without it, each swatch comes from the theme's `--accent` and `--bg` values. A theme that only has a light version can say so with `--theme-modes: light;` in its `:root` rule, and it's marked "Light only". While a light-only theme is on, the app shows light and the Light/Dark button is hidden. Your dark choice comes back when you switch to a theme that has one.

### Switching themes quickly

Click **Themes** in the sidebar to list your CSS themes without opening Settings. The menu stays open so you can try one theme after another. **Surprise me** picks a random theme from the pack in use, and **Turn off theme** goes back to the built-in look. Press **Ctrl+.** (**⌘.** on a Mac) for the next theme in the pack, and **Ctrl+Shift+.** for the one before.

Session notes inside the app (the plan preview and live mode) use the theme too, CSS theme included. To style them on their own, start a rule with `html[data-notes]`, for example `html[data-notes] .read { border-radius: 0; }`. Saved and printed notes keep their usual look.

## Theme values a CSS theme can set

Set these inside `html[data-style][data-family][data-base] { }` and the whole app follows, session notes included. For dark mode only, use `html[data-style][data-family][data-base="dark"]`. A plain `:root` rule loses to the built-in colours, so colours and fonts set there are ignored.

- **Colours:** `--bg`, `--surface`, `--surface-2`, `--surface-3`, `--text`, `--text-2`, `--text-3`, `--line`, `--accent`, `--accent-text`, `--accent-soft`, and the status colours `--good`, `--warn`, `--bad` and `--info`.
- **Corners:** `--r-xs` (tiny bits like checkboxes), `--r-sm`, `--r-md`, `--r-lg`, `--r-xl` and `--pill`. Set them all to `0` for square corners everywhere.
- **Corner shape:** `--corner-shape` is `round` by default. Set it to `bevel` for cut corners, or `notch`, `scoop`, `squircle` or `superellipse(…)`. Borders, shadows and focus rings follow the shape, and circles stay round. It works in the Windows app and in Chrome or Edge. Firefox, Safari and the Linux app window on GTK keep rounded corners for now.
- **Fonts:** `--font` (body text), `--font-display` (headings) and `--mono`.
- **Category colours:** `--cat-1` to `--cat-8` colour things by kind: graph dots, relationship lines, stats charts, encounter difficulty and calendar chips. Each slot is a hue: 1 red, 2 orange, 3 yellow, 4 green, 5 teal, 6 blue, 7 purple, 8 pink. Unset slots keep their usual colours.

Colours you pick yourself (timeline lanes, clocks, map pins, board notes, calendar events) stay as you picked them.

## Your own styles

`web/css/custom.css` is loaded last, so anything you put there wins, even over a CSS theme.
