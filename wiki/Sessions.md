# Sessions

- One folder per session: recap, player recap, plan, recording, transcript and notes (see [Your campaign folder](Your-campaign-folder)).
- Number, title, real date and in-world date for each session. Either can be one day or a range (a session played over two evenings, or one that covers several days in the world). Ranged sessions fill each of their days on the calendar and stretch across the timeline.

## Plan a session

- Build the plan out of **blocks**: scenes, read-aloud text with NPC lines and checks, notes and secrets, stat blocks, pictures and more. **Add a block** lists them, and typing `/` in an empty text block does too. Lore Studio renders the session notes page in your theme as you go.
- **Drag blocks** by the handle that shows when you point at one, between scenes too. Alt+Up and Alt+Down move a block from the keyboard. Deleting a block shows an **Undo** button, and Ctrl+Z undoes moves and deletes.
- **Click a block's handle** for more: put something beside it, duplicate it, or delete it. A scene's handle duplicates or deletes the scene, and the arrow next to it folds the scene away while you work on another.
- Ctrl+B and Ctrl+I make the selected words bold or italic.
- A **Session at a glance** scene gets a form for its timed list: what happens, how long, and whether it's a scene, a branch or free time.
- An **Encounter** link places one of your saved encounters in Foundry, hidden, when you click it in live mode.
- **Columns** put blocks side by side: a shop next to the scene, a picture beside your notes. Drop blocks into a column like anywhere else.
- **Always up**: one column that stays on screen in live mode whatever scene is open, for the things you keep scrolling back to.
- **Markdown** is one click away (the switch above the plan) and stays the saved file, `plan.md`. Edits in either view show up in the other, and anything the blocks don't have a form for is kept as you wrote it.
- A new plan starts from **Classic** (an opening, a scene, a fight, a shop and a cliffhanger, with hints in the empty blocks), **Blank**, or **Last session's layout**.
- **Open threads, right there**: above the plan, Lore Studio lists the open loose threads that involve the people and places your plan mentions. **Add to plan** drops a GM note about one at the cursor.
- **Previously on** pulls in the last recap, **Carry over** brings unplayed scenes forward, and **Suggest a scene** asks the AI for one that fits the lore and open threads.
- Already have HTML notes? **Convert to blocks** turns them into a plan. The original file is kept.
- Foundry links (a sound, a scene, a monster, a roll table, a handout) are in the block list too. Pick one with the cursor in a block's text and it goes in there; otherwise it becomes a chip you can drag onto any block to put it in that block's text. In Markdown they're written like `{actor:Goblin}`. They become one-click buttons while you run the plan. See [Foundry](Foundry#from-live-mode).

## Run it (live mode)

- One scene at a time, big and readable, with next/previous, a scratchpad for quick notes and a lore lookup. Play the scenes in any order: recaps follow the order you marked them finished in.
- The plan's columns show side by side, and each folds down to a strip with its title. The **Always up** column sits beside the scene and folds away too. A narrow window stacks them.
- **Rearrange** turns the open scene into blocks you can drag, change or add to mid-session. It saves to the plan as you go.
- What you tick and note during play goes into the recap draft along with the transcript.
- **People here**: the NPCs the current scene mentions show as cards with their look, voice, what they want and their secret. Click the pencil to fill them in (they're saved in your [GM vault](Lore-and-maps#gm-vault), never on the lore page), and the star to pin anyone else for the session.
- **Random tables**: tag a lore page `#table` and each list item is one result. Roll it from live mode; dice like `2d6` are rolled, `[[Another table]]` rolls that table too, and a plan's `{table:Name}` link rolls the matching table, with or without Foundry. Add a roll to the scratchpad with one click.

## Record → transcript → recap

- **OBS control**: start recording from the session page, mark named moments (they become chapters in a Hybrid MP4), stop. The recording is attached and transcribed automatically.
- **Transcription on your GPU** with faster-whisper (`large-v3-turbo`), in its own environment that the app installs for you. Works on any video or audio file.
- **Who said what**: with your mic and Discord on separate OBS audio tracks, every line is labelled *GM* or *Players*. Optional speaker detection (pyannote community-1) tells the players apart; name each voice once per session.
- **Spotlight**: who talked how much, as bars above the transcript, with each player's share of the players' talk time. Handy for noticing a quiet player. **Home → Campaign → Stats** adds it up across sessions, along with hours recorded, the pages your recaps mention most, and threads opened and resolved per session.
- **Export a transcript to share**: **Export** on the Transcript tab makes a readable copy (names, and timestamps if you like, as plain text or Markdown) that you can edit before saving, to cut table talk or anything players shouldn't see. It's saved in the campaign's `exports` folder, or copied to the clipboard.
- **Your names, spelled right**: character and place names from the lore are passed to Whisper as hints.
- **The AI drafts the recap**, and finds loose threads. See [AI](AI).

## Post to Discord

Post a recap through a webhook, with a preview that looks like Discord, your edits, and a confirmation. Choose the name, avatar, colour, title, footer, role ping and spoiler tags.
