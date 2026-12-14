import { expect, test } from "bun:test";
import {
  type Catalog,
  type View,
  type Prompt,
  icons,
  isDistant,
  parsePrompt,
  promptName,
  scorePoints,
  formatChoiceOption,
  updatedSelection,
  achievementCount,
  dogmaPreview,
} from "../src/model";

const options: Prompt = {
  prompt: "order",
  ordered: true,
  min: 0,
  max: 2,
  options: ["a", "b", "c", "d"].map((id) => ({ id, enabled: id !== "d" })),
};
test("ordered choices keep click order and reject disabled or excess choices", () => {
  const picked = ["b", "a"];
  expect(updatedSelection(options, ["b"], "a")).toEqual(picked);
  expect(updatedSelection(options, picked, "c")).toEqual(picked);
  expect(updatedSelection(options, picked, "b")).toEqual(["a"]);
  expect(updatedSelection(options, [], "d")).toEqual([]);
  expect(updatedSelection({ ...options, max: 1 }, ["a"], "c")).toEqual(["c"]);
});
test("only exposed symbols count, with both standard and special achievements", () => {
  const view = {
    piles: [
      { zone: "board", seat: "you", key: "red", cards: ["a", "b"], attrs: { splay: "left" } },
      { zone: "achievements", key: "1", seat: "you", count: 2 },
    ],
    store: { specials: { you: ["world"] } },
  } as unknown as View;
  const catalog = {
    cards: {
      a: {
        slots: [
          { icon: "castle", slot: "bottomRight" },
          { icon: "bulb", slot: "topLeft" },
        ],
      },
      b: {
        slots: [
          { icon: "hex", slot: "topLeft" },
          { icon: "castle", slot: "bottomLeft" },
        ],
      },
    },
    visible: { left: ["bottomRight"] },
  } as unknown as Catalog;
  expect(icons(view, "you", catalog)).toEqual({ castle: 2 });
  expect(achievementCount(view, "you")).toBe(3);
});

test("dogma previews respect the effect kinds, including ties", () => {
  const demand = { kind: "demand", text: "" };
  const regular = { kind: "non_demand", text: "" };
  expect(dogmaPreview([demand], 3, 2)).toBe("Demands apply");
  expect(dogmaPreview([regular], 3, 2)).toBe("Only you");
  expect(dogmaPreview([demand, regular], 3, 2)).toBe("Demands apply");
  for (const atlas of [2, 3]) {
    expect(dogmaPreview([demand], 2, atlas)).toBe("No dogma effects");
    expect(dogmaPreview([regular], 2, atlas)).toBe("Atlas shares");
    expect(dogmaPreview([demand, regular], 2, atlas)).toBe("Atlas shares");
  }
  const compel = { kind: "compel", text: "" };
  expect(dogmaPreview([compel], 3, 2)).toBe("No dogma effects");
  expect(dogmaPreview([compel], 2, 2)).toBe("Compel applies");
  expect(dogmaPreview([compel, regular], 2, 3)).toBe("Atlas shares · Compel applies");
  expect(dogmaPreview([regular], 2, 3, "Sage", true, true)).toBe("Sage may Parley to share");
  expect(dogmaPreview([demand], 3, 2, "Sage", true, true)).toBe("Demands apply (Sage may Parley)");
});

test("isDistant identifies non-adjacent seats in 4+ active-player games only", () => {
  const four = { seats: ["you", "bot", "bot2", "bot3"], store: {} } as unknown as View;
  expect(isDistant(four, "you", "bot2")).toBe(true);
  expect(isDistant(four, "bot", "bot3")).toBe(true);
  expect(isDistant(four, "you", "bot")).toBe(false);
  expect(isDistant(four, "you", "bot3")).toBe(false);
  const threeLeft = {
    seats: ["you", "bot", "bot2", "bot3"],
    store: { eliminated: ["bot3"] },
  } as unknown as View;
  expect(isDistant(threeLeft, "you", "bot2")).toBe(false);
});

test("formatChoiceOption formats Telescope achievement pool indices and std/sp achievement options", () => {
  const catalog = { special: { wonder: { name: "Wonder" } } } as unknown as Catalog;
  const opts = ["3_0", "3_1", "4_0", "5_0", "10_0"];
  expect(formatChoiceOption("3_0", opts, catalog)).toBe("Age 3 (#1)");
  expect(formatChoiceOption("3_1", opts, catalog)).toBe("Age 3 (#2)");
  expect(formatChoiceOption("4_0", opts, catalog)).toBe("Age 4");
  expect(formatChoiceOption("5_0", opts, catalog)).toBe("Age 5");
  expect(formatChoiceOption("10_0", opts, catalog)).toBe("Age 10");
  expect(formatChoiceOption("std:6", ["std:6", "sp:wonder"], catalog)).toBe("Age 6");
  expect(formatChoiceOption("sp:wonder", ["std:6", "sp:wonder"], catalog)).toBe("Wonder");
  expect(formatChoiceOption("junk3", ["exchange", "junk3"], catalog)).toBe("Junk Age 3 deck");
  expect(formatChoiceOption("yellow_right_purple_none", ["yellow_right_purple_none"], catalog)).toBe(
    "Splay yellow right, unsplay purple",
  );
  expect(formatChoiceOption("0_base_1", ["0_base_1", "1_echoes_3"], catalog)).toBe("Age 1 (Base)");
  expect(formatChoiceOption("B001", ["B001"], catalog)).toBeNull();
});

test("parsePrompt, promptName, and scorePoints handle card-scoped prompts, abbreviations, and public score backs", () => {
  expect(parsePrompt("base.parley_avoid_demand:U010")).toEqual({
    base: "base.parley_avoid_demand",
    cardId: "U010",
  });
  expect(parsePrompt("echoes.foreseen_dogma:E036")).toEqual({
    base: "echoes.foreseen_dogma",
    cardId: "E036",
  });
  expect(parsePrompt("U028.splay_yb_left")).toEqual({ base: "U028.splay_yb_left" });
  expect(promptName("U028.splay_yb_left")).toBe("Splay yellow or blue left");
  expect(promptName("U005.return_yb_board")).toBe("Return yellow or blue board");

  const catalog = {
    cards: {
      E001: {
        id: "E001",
        set: "echoes",
        age: 1,
        value: 1,
        slots: [{ slot: "bottomRight", icon: "bonus", bonus_points: 5 }],
      },
    },
    visible: {},
    sets: {},
  } as unknown as Catalog;
  const view = {
    viewer: "you",
    seats: ["you", "bot", "bot2"],
    piles: [
      {
        zone: "score",
        seat: "bot",
        count: 2,
        backs: [
          { age: 8, set: "base" },
          { age: 9, set: "echoes" },
        ],
        attrs: {},
      },
      { zone: "board", seat: "bot", key: "red", count: 1, cards: ["E001"], attrs: { splay: "none" } },
      { zone: "score", seat: "bot2", count: 2, attrs: {} },
    ],
    store: { specials: {} },
  } as unknown as View;
  expect(scorePoints(view, "bot", catalog)).toBe(22);
  expect(scorePoints(view, "bot2", catalog)).toBeNull();
});
