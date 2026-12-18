<p align="center">
  <a href="https://innovation-web-amplify.amplify.app/">
    <img src="docs/assets/banner.webp" alt="Innovation Client — Browser Tabletop for Innovation Ultimate" width="100%" />
  </a>
</p>

<h1 align="center">Innovation Client</h1>

<p align="center">
  A local-first and online-ready browser tabletop for <strong>Innovation Ultimate</strong> built with React, TypeScript, and Bun — 2–4 player matches against bots or friends across Base and all five expansions.
</p>

<p align="center">
  <a href="https://innovation-web-amplify.amplify.app/">
    <img src="https://img.shields.io/badge/▶_Play_Online-AWS_Amplify-e7c873?style=for-the-badge&labelColor=131728" alt="Play Online (AWS Amplify)" />
  </a>
  <a href="https://innovation-w8lw.onrender.com/">
    <img src="https://img.shields.io/badge/▶_Mirror_(Neural_Bots)-Render-4474a8?style=for-the-badge&labelColor=131728" alt="Play Online (Render Mirror)" />
  </a>
  <a href="https://github.com/innovation-gift">
    <img src="https://img.shields.io/badge/Org-innovation--gift-4474a8?style=for-the-badge&labelColor=131728" alt="innovation-gift organization" />
  </a>
  <img src="https://img.shields.io/badge/Sets-Base_%2B_5_Expansions_(705_Cards)-3e8e68?style=for-the-badge&labelColor=131728" alt="Base plus 5 Expansions" />
</p>

> **Play in your browser (AWS Amplify):** [**https://innovation-web-amplify.amplify.app/**](https://innovation-web-amplify.amplify.app/) _(AWS Amplify Gen 3 + managed PostgreSQL — heuristic bots, fast wake)._
> **Mirror (Render Free — neural ONNX bots):** [**https://innovation-w8lw.onrender.com/**](https://innovation-w8lw.onrender.com/) _(currently affected by Render Free Tier outage; initial wake after idle normally takes ~30 s)._
>
> **Unofficial hobby project:** Not affiliated in any way with Asmadi Games, Carl Chudyk, or Board Game Arena.

![Live 3-player desktop match with Base and all five expansions, separate extension decks, face-down backs, and clickable game log](docs/screenshots/table-desktop.webp)

## Features

- **2–4 player solo & multiplayer tables:** Play against up to three heuristic bots (`Atlas`, `Sage`, `Iris`), invite friends with single-use join links, or combine both. Tables sync in real time via Server-Sent Events (SSE) while enforcing strict per-seat hidden-information projections.
- **Base + all five expansions:** Start **Base** alone or mix any combination of **Unseen**, **Echoes**, **Cities**, **Artifacts**, and **Figures** (32 combinations, up to 705 cards when all engine plugins are present). Distinct family badges identify every card across hands, boards, choice lists, modals, and the Card Library without obscuring suit colors or printed symbol slots.
- **Expansion mechanics:**
  - **Unseen:** Private Safe for face-down secrets and eligible secret achievement claims.
  - **Echoes:** Forecast pile, visible bonus icons (highest counts at face value; each additional bonus adds 1), and reusable echo effects.
  - **Cities:** Meld triggers, flag and fountain achievements, and Endorse dogmas.
  - **Artifacts:** Display zone, mandatory free Showcase actions, Museums, and Museum check achievements.
  - **Figures:** Karma powers, Person and Food icons, Auspice and cross-board dogmas, board-color achievements, Age 0 cards, and the five Decrees.
- **Interactive table & clickable game log:** Accurate splay geometry and live exposed-symbol counts, optional remembered **Compact view**, stack inspector, searchable **Card Library**, built-in **How to Play** guide, and a live **Game Log** (up to 100 entries) where clicking any card name or thumbnail opens read-only card details.
- **Layered animated themes & accessibility:**
  - **Classic** opens on a 4-layer animated _Wonder_ pagoda diorama with a local-time celestial sky and animated koi pond (plus four additional background scenes).
  - **Christmas** switches to a 5-layer snowy alpine village with dynamic day/dusk/night lighting and snowfall behind the table.
  - Includes a persistent **Ambient motion** pause toggle and full `prefers-reduced-motion` support.
- **Synthesized Web Audio:** Locally synthesized background music (classic score and seasonal 6/8 bell carol) and sound effects with separate persisted volume/mute controls and automatic pause when the tab is hidden.
- **Resumable local sessions:** Seat credentials and match state are stored in local SQLite (`DATA_DIR`), letting you reload or resume mid-choice in the same browser profile.

## Screenshots

|                               Classic _Wonder_ Menu (Layered Diorama)                               |                                    Christmas Theme (Dynamic Night Sky)                                    |
| :-------------------------------------------------------------------------------------------------: | :-------------------------------------------------------------------------------------------------------: |
| ![Classic Wonder menu with layered pagoda diorama and koi pond](docs/screenshots/menu-classic.webp) | ![Christmas theme menu with layered snowy village and glowing tree](docs/screenshots/menu-christmas.webp) |

|                        New Game Setup (Players, Friends & Extensions)                         |                                     Clickable Game Log Card Details                                     |
| :-------------------------------------------------------------------------------------------: | :-----------------------------------------------------------------------------------------------------: |
| ![New Game modal selecting 3 players and all five expansions](docs/screenshots/new-game.webp) | ![Read-only Card Details modal opened from the live game log](docs/screenshots/table-card-inspect.webp) |

<p align="center">
  <img src="docs/screenshots/table-mobile.webp" alt="Responsive 390px mobile gameplay table" width="320" />
</p>

## Architecture

This repository contains the React/TypeScript frontend, the Bun HTTP/SSE session server, the heuristic bot driver, repo-owned theme artwork, and standalone unit/HTTP tests.

At runtime, the Bun server (`server/index.ts`) resolves the built `innovation` engine packages (`INNOVATION_ROOT`, defaulting to `../innovation`) and loads the plugin pack (`PLUGIN_PACK`, defaulting to sibling `../innovation-plugins` beside `INNOVATION_ROOT`):

- Built engine packages (`@innovation/server` and `@innovation/card-sdk`) resolved strictly via `package.json` `exports["."]`
- Game plugin pack (Base, Unseen, Echoes, Cities, Artifacts, Figures, and the `official` preset) loaded via `loadPluginPack()` and `PluginRegistry.fromPack()`
- The local `objects/` bundle under `INNOVATION_ROOT` (SQLite card catalog, manifest, icon glyphs, and card illustrations), which stays outside this repository

By default, the server boots the engine on a private ephemeral loopback port and stores seat tokens and match state in `.data/` (`engine.sqlite` and `sessions.sqlite`). Each browser receives only its own seat's engine projection.

## Getting Started

### Prerequisites

- [Bun](https://bun.sh/) `1.3.14`
- A built checkout of the companion `innovation` engine repository beside this directory (`../innovation`, or set `INNOVATION_ROOT`) built with `bun run build` and with its `objects/` asset bundle in place
- A built checkout of the companion `innovation-plugins` pack beside `INNOVATION_ROOT` (`../innovation-plugins`, or set `PLUGIN_PACK`) built with `bun run build`

### Install and Run

```sh
bun install --frozen-lockfile
bun run start
```

Open `http://127.0.0.1:4173/` and choose **New Game**. Select 2–4 players, choose how many of them are **Humans** (you plus friends; the rest are bots), pick any combination of extensions, and choose **Start game**. Under **Rules** you can change the achievements needed to win (the final number, expansions included) and the highest age in play; lower values make short games for testing endgames.

- **All-bot games:** Set **Humans** to **0** and bots play every seat while you watch from yours. Pause or switch to fast mode from the table toolbar. With a low achievement target this plays a full game to the endgame in seconds, which is handy for testing.

- **Opponent boards** follow the active player; select any opponent tab to inspect their board for the rest of the turn. Each seat keeps a consistent color, name, and emblem across every screen.
- **Continue / Replace game:** Each browser profile keeps one active match per server port. Closing **New Game** preserves an active match; **Replace game** confirms a fresh deal. Clearing browser cookies drops access to the saved seat.
- **Parallel instances:** To run a separate instance against a different engine checkout or ruleset without mixing saves, assign a dedicated port and data directory:

```sh
PORT=4174 DATA_DIR=.data/expanded bun run start
```

### Playing with Friends

1. In **New Game**, choose the total player count, set **Humans** to you plus the friends you are inviting, and enter your display name.
2. After the deal, copy and send one single-use invite link per friend (also available from the toolbar invite button while seats remain open).
3. Each friend opens their link, enters a name, and clicks **Take your seat**. Choose **Use a bot** beside an unclaimed link if someone cannot join.

By default the server only binds to `127.0.0.1`. To let friends connect:

- **Home network (LAN):** Listen on all interfaces and publish your machine's LAN URL:

  ```sh
  HOST=0.0.0.0 PUBLIC_URL=http://<your-lan-ip>:4173 bun run start
  ```

- **Over the internet:** Keep the default `HOST=127.0.0.1`, place an HTTPS reverse proxy or tunnel in front of port `4173`, and set `PUBLIC_URL` to its public HTTPS origin.

The server accepts requests only for `localhost`, `127.0.0.1`, or the configured `PUBLIC_URL` host. Anyone who can reach that address can start games on your engine, so share it only with people you trust. **Copy link** requires HTTPS or `localhost`; over plain LAN HTTP, select and copy the invite URL directly.

### Admin Dashboard

Start the server with `ADMIN_TOKEN` set, open `/#admin`, and sign in with that token:

```bash
ADMIN_TOKEN=$(openssl rand -hex 24) bun run start
```

The dashboard lists every table on this server, newest first: whether it is live, finished or closed, its players, sets, moves, and when it started and last moved. **Watch** opens a table live:

- **Bots-only games** show every hand. The dashboard can run their bots (play, pause, fast), so a game keeps going after its host closes the tab.
- **Games with people** show only public cards, as spectators see them, and cannot be run from here.

Each browser signs in once. Changing `ADMIN_TOKEN` signs every browser out.

## Configuration

| Variable              | Default                                            | Description                                                                                                 |
| --------------------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `INNOVATION_ROOT`     | `../innovation`                                    | Built engine checkout (`@innovation/server`, `@innovation/card-sdk`) and local `objects/` bundle            |
| `PLUGIN_PACK`         | `../innovation-plugins` (beside `INNOVATION_ROOT`) | Plugin pack directory, module file, or package specifier loaded via `loadPluginPack()`                      |
| `ENGINE_URL`          | Unset                                              | Optional origin of an already-running, trusted engine HTTP server with matching plugins and official preset |
| `PORT`                | `4173`                                             | HTTP port for the web client server                                                                         |
| `HOST`                | `127.0.0.1`                                        | Bind address (`0.0.0.0` to accept LAN connections)                                                          |
| `PUBLIC_URL`          | Unset                                              | External origin used for invite links and Host-header allowlisting                                          |
| `DATA_DIR`            | `.data`                                            | Directory for local SQLite session and embedded engine databases (keep private)                             |
| `ADMIN_TOKEN`         | Unset                                              | Turns on the admin dashboard at `/#admin`. Use a long random secret (at least 16 characters)                |
| `DATABASE_URL`        | Unset                                              | Optional PostgreSQL URL (or `POSTGRES_HOST`) to snapshot SQLite across restarts and record finished replays |
| `PERSIST_DEBOUNCE_MS` | `5000`                                             | Debounce interval in ms between PostgreSQL SQLite snapshot uploads                                          |
| `COOKIE_NAME`         | `innovation_<PORT>`                                | Optional override for the HTTP session cookie name                                                          |

## Verification & Testing

### Standalone Checks (No Engine Required)

CI runs these checks using only this repository, exercising package-export loader and catalog resolution, HTTP/SSE sessions, multiplayer invite rules, log parsing, celestial sky math, and table logic against an in-process fake engine:

```sh
bun run format:check
bun run lint
bun run typecheck
bun run build
bun run test
```

### Live Engine & Browser Suites

With the built companion engine, plugin pack, and assets available, run the live HTTP integration tests and Playwright end-to-end suite (Google Chrome by default; Playwright starts port `4173` or reuses an already-running server):

```sh
bun test integration
bun run test:browser
```

Set `PORT=4174` when targeting a separate instance. The integration suite verifies seat visibility and plays combinations of player counts and extensions to terminal states; the Playwright suite covers desktop and 390 px phone layouts, Card Library, reload recovery, splay slot geometry, compact view, Web Audio output, reduced motion and ambient pause, layered themes, clickable log inspection, card family badges, Safe/Forecast/Cities/Artifacts/Figures flows, and full matches.

## Innovation Gift Ecosystem

Part of the [**`innovation-gift`**](https://github.com/innovation-gift) open-source fan ecosystem — [**Play Online**](https://innovation-w8lw.onrender.com/).

- [**`innovation`**](https://github.com/innovation-gift/innovation) — Deterministic card-game engine, `@innovation/card-sdk`, and HTTP/SSE/SQLite server
- [**`innovation-plugins`**](https://github.com/innovation-gift/innovation-plugins) — Base + 5 expansion ruleset plugins
- [**`innobot`**](https://github.com/innovation-gift/innobot) — PPO self-play RL harness and ONNX neural bot
- [**`innovation-online`**](https://github.com/innovation-gift/innovation-online) — Docker, Render, and Neon PostgreSQL hosting stack
- [**`innovation-player`**](https://github.com/innovation-gift/innovation-player) — Python CLI client and bot party simulator

## License & Disclaimer

The original client and server source code in this repository is licensed under the **GNU General Public License v3.0** — see [LICENSE](LICENSE) for full terms.

**Unofficial Hobby Project Disclaimer:** _Innovation_ and _Innovation Ultimate_ are designed by Carl Chudyk and published by Asmadi Games. This repository is a personal, independent, non-commercial hobby project and is **not affiliated in any way with, sponsored by, or endorsed by Asmadi Games**, Carl Chudyk, Board Game Arena (BGA), or any other rights holder. This repository distributes original client/server code, repo-owned theme scenes, and illustrative UI screenshots — no game rules engine, card database, or external asset bundle is distributed here, and this license grants no rights to any third-party intellectual property or trademarks.
