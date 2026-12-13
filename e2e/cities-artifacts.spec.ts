import { expect, test } from "@playwright/test";
import { type Catalog, pile } from "../src/model";
import { position } from "./table.fixture";

for (const width of [1440, 390]) {
  test(`showcase, Museum and Endorse controls submit their exact legal actions at ${width}px`, async ({
    page,
  }) => {
    const catalog: Catalog = await (await page.request.get("/api/catalog")).json();
    const game = position();
    game.extensions = ["cities", "artifacts"];
    game.view.store.museumSupply = 5;
    const v = game.view;
    const city = pile(v, "board", "you", "red");
    city.cards = ["C001"];
    city.count = 1;
    city.attrs.splay = "none";
    v.piles.push(
      { zone: "display", seat: "you", count: 1, cards: ["A077"], attrs: {} },
      { zone: "museum", seat: "you", count: 0, cards: [], attrs: {} },
    );
    game.legalActions = [{ type: "showcase", dogma: false }];
    const artifact = catalog.cards.A077;
    const dogma = pile(v, "board", "you", "blue").cards?.at(-1);
    if (!dogma) throw Error("The fixture must have a dogma card");
    const junk = catalog.cards.B018;
    const requests: number[] = [];
    await page.route("**/api/game", (route) => route.fulfill({ json: game }));
    await page.route("**/api/move", (route) => {
      const { index } = route.request().postDataJSON();
      requests.push(index);
      if (requests.length === 1) {
        const display = pile(v, "display", "you");
        display.count = 0;
        display.cards = [];
        const museum = pile(v, "museum", "you");
        museum.count = 1;
        museum.cards = [artifact.id];
        v.store.museumSupply = 4;
        game.legalActions = [
          { type: "meld", card: artifact.id },
          {
            type: "dogma",
            color: "blue",
            card: dogma,
            endorseCityColor: "red",
            endorseJunkCard: junk.id,
          },
          { type: "dogma", color: "blue", card: dogma },
        ];
      }
      if (requests.length === 3) {
        const display = pile(v, "display", "you");
        display.count = 1;
        display.cards = ["A012"];
        game.legalActions = [
          { type: "showcase", dogma: false },
          { type: "showcase", dogma: true },
        ];
      }
      game.streamSeq++;
      return route.fulfill({ json: game });
    });
    await page.setViewportSize({ width, height: width > 500 ? 900 : 844 });
    await page.goto("/#play");
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const dialog = page.getByRole("dialog");
    await expect(button("You · Athens").locator("[data-slot]")).toHaveCount(6);
    await expect(button("Showcase")).toBeEnabled();
    await button("Showcase").click();
    await expect(dialog).toContainText("Age 8 face down · Value 11 face up");
    await expect(button("Showcase with dogma")).toHaveCount(0);
    await page.screenshot({ path: `.data/showcase-${width}.png` });
    await button("Showcase without dogma").click();
    await expect(button("Museum · 1").last()).toBeVisible();
    await button("Museum · 1").click();
    await expect(dialog).toContainText("4 museum markers left");
    await dialog.getByRole("button", { name: /Battleship Yamato/ }).click();
    await button("Meld from Museum").click();
    await button(`You · ${catalog.cards[dogma].name}`).click();
    await expect(button("Activate dogma")).toBeEnabled();
    await expect(dialog.getByRole("heading", { name: "Endorse dogma" })).toBeVisible();
    await page.screenshot({ path: `.data/endorse-${width}.png` });
    await dialog.getByRole("button", { name: `Endorse with Athens Junk ${junk.name}` }).click();
    await expect(button("Showcase")).toBeEnabled();
    await button("Showcase").click();
    await expect(button("Showcase without dogma")).toBeVisible();
    await button("Showcase with dogma").click();
    await expect.poll(() => requests).toEqual([0, 0, 1, 1]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}
