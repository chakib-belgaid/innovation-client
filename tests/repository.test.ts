import { expect, test } from "bun:test";
import manifest from "../package.json";

test("the web client stays private and can be installed without the engine checkout", () => {
  expect(manifest.private).toBe(true);
  expect(JSON.stringify(manifest)).not.toMatch(/"(workspace:|file:|link:)/);
});
