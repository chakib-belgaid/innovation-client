import { expect, test } from "bun:test";
import {
  type Catalog,
  type View,
  type Prompt,
  icons,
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
});
