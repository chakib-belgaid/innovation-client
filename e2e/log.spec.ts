import { expect, test } from "@playwright/test";
import { position } from "./table.fixture";

test("pending choice instructions expire after the response, including in history", async ({ page }) => {
  const initial = position();
  const waiting = structuredClone(initial);
  waiting.streamSeq++;
  waiting.view.pending = { seat: "bot", own: false, prompt: "B012.pick" };
  waiting.legalActions = [];
  waiting.history.unshift("You activated Writing.");
  const resolved = structuredClone(waiting);
  resolved.streamSeq++;
  resolved.view.pending = null;
  resolved.legalActions = initial.legalActions;
  let finish: () => void = () => {};
  const decision = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let step = 0;
  await page.route("**/api/game", (route) => route.fulfill({ json: step ? resolved : initial }));
  await page.route("**/api/move", async (route) => {
    if (++step === 1) return route.fulfill({ json: waiting });
    await decision;
    return route.fulfill({ json: resolved });
  });
  await page.goto("/#play");
  await page.getByRole("button", { name: "You · Writing" }).click();
  await page.getByRole("button", { name: "Activate dogma" }).click();
  const log = page.getByRole("log");
  await expect(log).toContainText("Waiting for Atlas.");
  finish();
  await expect(log).toContainText("Atlas responded to Writing.");
  await expect(log).not.toContainText("Waiting for Atlas.");
  await page.reload();
  await page.getByRole("button", { name: "Open full game log" }).click();
  await expect(page.getByRole("dialog")).toContainText("Atlas responded to Writing.");
  await expect(page.getByRole("dialog")).not.toContainText("Waiting for Atlas.");
});
