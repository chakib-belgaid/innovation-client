# Innovation Web

Play against one to three computer opponents, invite friends to take their seats, or mix both. **New Game** includes Base and lets you add any combination of Unseen, Echoes, Cities, Artifacts and Figures. The picker counts only cards with complete handlers in the installed engine. You can browse each set in the Card Library.

## Play locally

Use Bun 1.3.14 and place built checkouts of the `innovation` engine (`bun run build`) and the `innovation-plugins` pack (`bun run build`) beside this repository (or point to them with `INNOVATION_ROOT` and `PLUGIN_PACK`). The client resolves `@innovation/server` and `@innovation/card-sdk` through their package exports, loads Base, Unseen, Echoes, Cities, Artifacts, Figures, and the `official` preset via `loadPluginPack()`, and reads the supplied `objects/` bundle (SQLite catalog, manifest, glyphs, and illustrations) from `INNOVATION_ROOT`. The private bundle stays outside this repository.

```sh
bun install --frozen-lockfile
bun run start
```

Open [the table](http://127.0.0.1:4173/) and choose **New Game**. Choose two, three or four players including yourself, select the extensions, then choose **Start game**. If a match is in progress, closing the picker preserves it. **Replace game** confirms a fresh deal. Pick a starting card. On your turn, select a hand card to meld it or a top card to activate its dogma. Select an achievement when it becomes available.

- **Opponent boards** follow the active player. Select a name to inspect that board for the rest of the turn. Each seat keeps its color on every screen: gold for the host, then blue, green and purple (Atlas, Sage and Iris when bots play them). Names and emblems identify the players alongside the colors.
- **Game log** shows recent moves beside the board or above it on smaller screens. Open it for up to 100 entries. Turn numbers and effect details survive a reload in the same tab. In a new tab the log starts with the server's shorter action summaries.
- **Compact view** beside your hand hides the exposed edges and individual symbols on the board. The totals beside each player still count exactly the slots revealed by the engine's splay rules. Open a stack to inspect all its cards and see the exposed symbols. The browser remembers your view.
- **Theme** defaults to Classic. Select **Christmas** on the main menu or use the tree button during play. A bell carol plays from the menu through the match, and snow falls behind the cards. Reduced motion keeps the snow still. Each browser remembers its own choice.
- **Sound** starts after a button press. The speaker opens separate volume and mute controls for the original, locally synthesized music and game effects. Both settings persist. Audio pauses when the tab is hidden.
- **Reduced motion** follows the system setting. Moves still appear in the log when animations are disabled.

Unseen adds a Safe. Open it to see the back of each secret and claim eligible achievements. Echoes adds a Forecast and visible bonuses. Cities adds meld triggers, flag and fountain achievements, and Endorse dogmas. Artifacts adds Display, mandatory free Showcase turns, Museums, and Museum check achievements. Figures adds Karma-powered leaders, Person and Food icons, Auspice and cross-board dogmas, board-color achievements, Age 0 cards, and the five Decrees. The highest visible bonus counts at face value and every other bonus adds one point. Each extension raises the winning target by one; Unseen, Echoes and Cities each add five special achievements, Artifacts adds Museum check achievements, and Figures adds five Decrees. The supply shows the total cards left in all active decks for each age.

The Bun server starts the engine on a private loopback port by default. It keeps each seat’s credentials in a local SQLite database. Each browser receives only its own seat's projection. Each bot chooses from its own legal actions. The game advances while a table is open.

Each browser profile has one current match per server port. Reload the tab or choose **Continue** in the same browser to resume, including during a choice. Starting a replacement game changes the active save. Clearing cookies loses access to the saved match. Keep the data directory private.

## Play with friends

In **New Game**, choose how many of the other seats go to friends and enter the name the table shows for you. After the deal, the opening screen lists one invite link per friend. Each link seats one person, once. Send it however you like. Your friend opens it, enters a name and chooses **Take your seat**. Bots play the remaining seats.

The game waits for every opening card. If a friend can't come, choose **Use a bot** beside their link. While seats are still open, the toolbar's invite button shows the remaining links. Every browser at the table updates as soon as anyone moves, and any of them can advance a bot. **Copy link** needs HTTPS or localhost. Otherwise, select the link and copy it.

A seat belongs to the browser that claimed it. A host who starts another game closes the shared table for everyone. A friend who starts or joins another game hands their seat to a bot.

By default the server only answers on this machine. To let friends in, publish the address they will use. On a home network, listen on all interfaces and use your machine's LAN address:

```sh
HOST=0.0.0.0 PUBLIC_URL=http://192.168.1.20:4173 bun run start
```

Over the internet, keep the default `HOST`, put an HTTPS tunnel or reverse proxy in front of the local port, and set `PUBLIC_URL` to its address. The server answers only requests addressed to `localhost`, `127.0.0.1` or the `PUBLIC_URL` host. Anyone who can reach that address can also start their own games on your engine, so share it only with people you trust.

If another engine version is already running, keep its saves separate. For example, `PORT=4174 DATA_DIR=.data/expanded bun run start` starts an independent [table on port 4174](http://127.0.0.1:4174/). Use the same port and directory when resuming those games. Ruleset changes can prevent an older engine save from loading.

| Setting           | Default                                            | Purpose                                                                                            |
| ----------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `INNOVATION_ROOT` | `../innovation`                                    | Built engine checkout (`@innovation/server`, `@innovation/card-sdk`) and local `objects/` bundle   |
| `PLUGIN_PACK`     | `../innovation-plugins` (beside `INNOVATION_ROOT`) | Plugin pack directory, module file, or package specifier loaded via `loadPluginPack()`             |
| `ENGINE_URL`      | Unset                                              | Optional existing, trusted engine HTTP origin with the same registered plugins and official preset |
| `PORT`            | `4173`                                             | Frontend port                                                                                      |
| `HOST`            | `127.0.0.1`                                        | Interface the server listens on. Use `0.0.0.0` to accept connections from your network             |
| `PUBLIC_URL`      | Unset                                              | Address friends use. Invite links point there, and requests for its host are accepted              |
| `DATA_DIR`        | `.data`                                            | Local sessions and embedded engine database                                                        |

## Verification

The standalone CI checks use only this repository. They include the multiplayer rules, played over HTTP against a small fake engine.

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
