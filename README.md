# Innovation Web

Play against one to three computer opponents. **New Game** includes Base and lets you add Unseen, Echoes or both. The picker counts only cards with complete effect handlers in the installed engine. You can browse each set in the Card Library.

## Play locally

Use Bun 1.3.14 and place the existing `innovation` engine checkout beside this repository. Install the engine's workspace dependencies there first. The client loads the engine's Base, Unseen and Echoes plugins, `presets/official.json` for combined games, and the supplied `objects/` bundle, including the SQLite catalog, manifest, glyphs and illustrations. The private bundle stays outside this repository.

```sh
bun install --frozen-lockfile
bun run start
```

Open [the table](http://127.0.0.1:4173/) and choose **New Game**. Choose two, three or four players including yourself, select the extensions, then choose **Start game**. If a match is in progress, closing the picker preserves it. **Replace game** confirms a fresh deal. Pick a starting card. On your turn, select a hand card to meld it or a top card to activate its dogma. Select an achievement when it becomes available.

- **Opponent boards** follow the active player. Select a name to inspect that board for the rest of the turn. Claimed special achievements use gold for you, blue for Atlas, green for Sage and purple for Iris. Names and emblems identify the players alongside the colors.
- **Game log** shows recent moves beside the board or above it on smaller screens. Open it for up to 100 entries. Turn numbers and effect details survive a reload in the same tab. In a new tab the log starts with the server's shorter action summaries.
- **Compact view** beside your hand hides the exposed edges and individual symbols on the board. The totals beside each player still count exactly the slots revealed by the engine's splay rules. Open a stack to inspect all its cards and see the exposed symbols. The browser remembers your view.
- **Sound** starts after a button press. The speaker opens separate volume and mute controls for the original, locally synthesized music and game effects. Both settings persist. Audio pauses when the tab is hidden.
- **Reduced motion** follows the system setting. Moves still appear in the log when animations are disabled.

Unseen adds a Safe. Open it to see the back of each secret and claim eligible achievements. Echoes adds a Forecast and visible bonuses. The highest visible bonus counts at face value and every other bonus adds one point. Each extension adds five special achievements and raises the winning target by one. The supply shows the total cards left in all active decks for each age.

The Bun server starts the engine on a private loopback port by default. It keeps each seat’s credentials in a local SQLite database. Only the human seat's projection reaches the browser. Each bot chooses from its own legal actions. The game advances while the table is open.

Each browser profile has one current match per server port. Reload the tab or choose **Continue** in the same browser to resume, including during a choice. Starting a replacement game changes the active save. Clearing cookies loses access to the saved match. Keep the data directory private.

If another engine version is already running, keep its saves separate. For example, `PORT=4174 DATA_DIR=.data/expanded bun run start` starts an independent [table on port 4174](http://127.0.0.1:4174/). Use the same port and directory when resuming those games. Ruleset changes can prevent an older engine save from loading.

| Setting           | Default         | Purpose                                                                                            |
| ----------------- | --------------- | -------------------------------------------------------------------------------------------------- |
| `INNOVATION_ROOT` | `../innovation` | Engine checkout and local art bundle                                                               |
| `ENGINE_URL`      | Unset           | Optional existing, trusted engine HTTP origin with the same registered plugins and official preset |
| `PORT`            | `4173`          | Frontend loopback port                                                                             |
| `DATA_DIR`        | `.data`         | Local sessions and embedded engine database                                                        |

## Verification

The standalone CI checks use only this repository.

```sh
bun run format:check
bun run lint
bun run typecheck
bun run build
bun run test
```

For live verification, provide the matching engine and assets. The browser suite uses Google Chrome by default. Playwright starts the app on port 4173 if it is idle, or reuses the running app. These tests use isolated browser contexts and create test games.

```sh
bun test integration
bun run test:browser
```

Set `PORT=4174` for the browser command when using the independent table. The HTTP tests check visibility and play all twelve combinations of seat count and extensions to a terminal state. The browser tests exercise desktop and phone layouts, the library, reload recovery, icon positions and totals for each splay, compact view, audio output, private draws, reduced motion, extension selection, cancellation, Safe claims, and full base and combined games via the controls. Decks are shuffled by the engine, so a single run does not cover every effect or victory condition.
