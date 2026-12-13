import { expect, test } from "bun:test";
import { selectExtensions } from "../server/matches";

test("only installed extensions are allowed, in a stable order with Base implicit", () => {
  expect(selectExtensions([])).toEqual([]);
  expect(selectExtensions(["echoes", "unseen"])).toEqual(["unseen", "echoes"]);
  for (const selection of [null, "echoes", ["base"], ["unseen", "unseen"], ["cities"], [{}]]) {
    expect(() => selectExtensions(selection)).toThrow("extension");
  }
});
