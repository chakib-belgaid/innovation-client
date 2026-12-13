import { position } from "../e2e/table.fixture";
import { type Catalog, bonusPoints, pile } from "../src/model";
import { expect, test } from "bun:test";
import { selectedSeats, selectExtensions } from "../server/matches";

test("only installed extensions are allowed, in a stable order with Base implicit", () => {
  expect(selectExtensions([])).toEqual([]);
  expect(selectExtensions(["artifacts", "echoes", "unseen", "cities"])).toEqual([
    "unseen",
    "echoes",
    "cities",
    "artifacts",
  ]);
  for (const selection of [null, "echoes", ["base"], ["unseen", "unseen"], ["figures"], [{}]]) {
    expect(() => selectExtensions(selection)).toThrow("extension");
  }
});

test("splayed Echoes bonuses use the highest visible value plus one for each other bonus", () => {
  const game = position();
  const catalog = {
    cards: Object.fromEntries(
      game.view.piles.flatMap((p) => p.cards ?? []).map((id) => [id, { slots: [] }]),
    ),
    visible: { left: ["bottomRight"] },
  } as unknown as Catalog;
  const red = pile(game.view, "board", "you", "red");
  const bonus = (bonus_points: number, slot: string) => ({ icon: "bonus", bonus_points, slot });
  catalog.cards.B001.slots = [bonus(9, "bottomLeft"), bonus(4, "bottomRight")];
  catalog.cards.B002.slots = [bonus(3, "bottomRight")];
  catalog.cards.B003.slots = [bonus(1, "bottomRight")];
  expect(bonusPoints(game.view, "you", catalog)).toBe(6);
  red.attrs.splay = "none";
  expect(bonusPoints(game.view, "you", catalog)).toBe(1);
});

test("player counts must be integers from 2 to 4", () => {
  for (const count of [1, 5, 3.5, "3", false, null])
    expect(() => selectedSeats(count)).toThrow("players");
  expect(selectedSeats(4)).toEqual(["you", "bot", "bot2", "bot3"]);
});
