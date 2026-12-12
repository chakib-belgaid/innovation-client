# Innovation Web

Play a two-player base game against Atlas, a heuristic opponent. The opening screen also offers a searchable library of 115 cards and a short rules guide.

## Play locally

Use Bun 1.3.14 and place the existing `innovation` engine checkout beside this repository. Install the engine's workspace dependencies there first. The client reads the engine's `packages/base/cards.json` and the supplied `objects/` bundle, including the SQLite catalog, manifest, glyphs and illustrations. The private bundle stays outside this repository.

```sh
bun install --frozen-lockfile
bun run start
```

Open [the table](http://127.0.0.1:4173/) and choose **New Game**. Pick a starting card. On your turn, select a hand card to meld it or a top card to activate its dogma. Select an achievement when it becomes available.

- **Game log** shows recent moves beside the board or above it on smaller screens. Open it for up to 100 entries. Turn numbers and effect details survive a reload in the same tab. In a new tab the log starts with the server's shorter action summaries.
- **Compact view** beside your hand hides the exposed edges and individual symbols on the board. The totals beside each player still count exactly the slots revealed by the engine's splay rules. Open a stack to inspect all its cards and see the exposed symbols. The browser remembers your view.
- **Sound** starts after a button press. The speaker opens separate volume and mute controls for the original, locally synthesized music and game effects. Both settings persist. Audio pauses when the tab is hidden.
- **Reduced motion** follows the system setting. Moves still appear in the log when animations are disabled.

The Bun server starts the engine on a private loopback port by default. It keeps both seat credentials in a local SQLite database. Only the human seat's projection reaches the browser. The bot chooses from its own legal actions. The game advances while the table is open.

Each browser profile has one current match per server port. Reload the tab or choose **Continue** in the same browser to resume, including during a choice. Starting a replacement game changes the active save. Clearing cookies loses access to the saved match. Keep the data directory private.

| Setting           | Default         | Purpose                                                                  |
| ----------------- | --------------- | ------------------------------------------------------------------------ |
| `INNOVATION_ROOT` | `../innovation` | Engine checkout and local art bundle                                     |
| `ENGINE_URL`      | Unset           | Optional existing, trusted engine HTTP origin with compatible base rules |
| `PORT`            | `4173`          | Frontend loopback port                                                   |
| `DATA_DIR`        | `.data`         | Local sessions and embedded engine database                              |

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

The HTTP test checks visibility and plays to a terminal state. The browser tests exercise desktop and phone layouts, the library, reload recovery, icon positions and totals for each splay, compact view, audio output, private draws, reduced motion and a full game via the controls. Decks are shuffled by the engine, so a single run does not cover every effect or victory condition.
