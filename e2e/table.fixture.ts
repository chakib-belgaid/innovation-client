import { type Game, type Pile, colors, eras } from "../src/model";

export function position(): Game {
  const fans = ["left", "right", "up", "aslant", "none"];
  const decks: Pile[] = eras.map((age) => ({
    zone: "deck",
    key: String(age),
    count: age < 3 ? 0 : 8,
    attrs: {},
  }));
  const boards: Pile[] = colors.map((key, i) => ({
    zone: "board",
    seat: "you",
    key,
    count: 3,
    cards: [1, 2, 3].map((n) => `B${String(i * 3 + n).padStart(3, "0")}`),
    attrs: { splay: fans[i] },
  }));
  return {
    version: 14,
    streamSeq: 95,
    resolution: null,
    history: [
      "Atlas melded Calendar.",
      "Atlas drew a card.",
      "You activated Writing.",
      "You melded Writing.",
      "Atlas melded Construction.",
      "Atlas drew a card.",
    ],
    legalActions: [
      { type: "draw", age: 1 },
      { type: "meld", card: "B018" },
      { type: "dogma", color: "blue", card: "B012" },
    ],
    view: {
      matchId: "fixture",
      viewer: "you",
      seats: ["you", "bot"],
      pending: null,
      status: { finished: false, winners: [], reason: null },
      piles: [
        ...decks,
        ...boards,
        { zone: "board", seat: "bot", key: "red", count: 1, cards: ["B016"], attrs: {} },
        { zone: "board", seat: "bot", key: "blue", count: 1, cards: ["B022"], attrs: {} },
        { zone: "hand", seat: "you", count: 2, cards: ["B018", "B024"], attrs: {} },
        { zone: "hand", seat: "bot", count: 3, attrs: {} },
      ],
      store: {
        turn: { phase: "playing", turnNumber: 11, actionsRemaining: 2, active: 0 },
        target: 6,
        specials: { you: [], bot: [] },
        specialPool: [],
        meldCommitted: { you: false, bot: false },
      },
    },
  };
}
