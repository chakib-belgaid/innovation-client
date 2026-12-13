import { expect, test } from "@playwright/test";
import { position } from "./table.fixture";

declare global {
  interface Window {
    channelLevels: () => number[];
  }
}

test("music and effects produce audio after a gesture and mute independently", async ({ page }) => {
  await page.addInitScript(() => {
    const buses: AnalyserNode[] = [];
    window.channelLevels = () =>
      buses.map((node) => {
        const pcm = new Float32Array(node.fftSize);
        node.getFloatTimeDomainData(pcm);
        return Math.max(...pcm.map(Math.abs));
      });
    // Meter the two output buses without recording anything from the device.
    window.AudioContext = class extends AudioContext {
      createGain() {
        const gain = super.createGain();
        if (buses.length < 2) {
          const meter = this.createAnalyser();
          gain.connect(meter);
          buses.push(meter);
        }
        return gain;
      }
    };
  });
  await page.route("**/api/game", (route) => route.fulfill({ json: position() }));
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/#play");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const peak = (channel: number) => page.evaluate((i) => window.channelLevels()[i], channel);
  await expect(button("Audio settings")).toBeVisible();
  expect(await page.evaluate(() => window.channelLevels())).toEqual([]);
  await button("Audio settings").click();
  await expect.poll(() => peak(0)).toBeGreaterThan(0.001);
  await page.screenshot({ path: ".data/audio.png" });
  await button("Mute background music").click();
  await expect.poll(() => peak(0)).toBeLessThan(0.0001);
  await button("Mute sound effects").click();
  await button("Enable sound effects").click();
  await expect.poll(() => peak(1)).toBeGreaterThan(0.001);
  await button("Enable background music").click();
  await button("Mute sound effects").click();
  await expect.poll(() => peak(0)).toBeGreaterThan(0.001);
  await expect.poll(() => peak(1)).toBeLessThan(0.0001);
  await page.getByLabel("Background music", { exact: true }).press("ArrowRight");
  await page.reload();
  await button("Audio settings").click();
  await expect(page.getByLabel("Background music", { exact: true })).toHaveValue("29");
  await expect(page.getByLabel("Sound effects", { exact: true })).toHaveValue("0");
});
