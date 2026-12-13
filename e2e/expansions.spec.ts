import { expect, test } from "@playwright/test";
import { type Catalog, pile } from "../src/model";
import { position } from "./table.fixture";

for (const width of [1440, 390]) {
  test(`Cities, Artifacts, and Figures controls submit exact legal actions at ${width}px`, async ({
    page,
  }) => {
    const catalog: Catalog = await (await page.request.get("/api/catalog")).json();
    const game = position();
    game.extensions = ["cities", "artifacts", "figures"];
    const v = game.view;
    v.store.museumSupply = 5;
    v.store.decrees = {
      "figures-war": "bot",
      "figures-trade": null,
      "figures-expansion": null,
      "figures-rivalry": null,
      "figures-advancement": null,
    };
    v.store.age0Introduced = true;
    const city = pile(v, "board", "you", "red");
    city.cards = ["C001"];
    city.count = 1;
    city.attrs.splay = "none";
    const green = pile(v, "board", "you", "green");
    green.cards = ["F074"];
    green.count = 1;
    green.attrs.splay = "none";
    const oppHand = pile(v, "hand", "bot");
    oppHand.cards = ["B024"];
    oppHand.count = 1;
    v.piles.push(
      { zone: "display", seat: "you", count: 1, cards: ["A077"], attrs: {} },
      { zone: "museum", seat: "you", count: 0, cards: [], attrs: {} },
      { zone: "figuresDeck", key: "0", count: 15, attrs: {} },
    );
    game.legalActions = [{ type: "showcase", dogma: false }];
    const artifact = catalog.cards.A077;
    const dogma = pile(v, "board", "you", "blue").cards?.at(-1);
    const oppBlue = pile(v, "board", "bot", "blue").cards?.at(-1);
    if (!dogma || !oppBlue) throw Error("The fixture must have dogma cards");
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
          { type: "dogma", color: "blue", card: dogma, auspice: true },
          { type: "dogma", color: "blue", card: dogma },
          { type: "dogma", color: "blue", boardOwner: "bot", card: oppBlue },
          { type: "decree", decreeId: "figures-war" },
          { type: "decree", decreeId: "figures-trade" },
          { type: "achieve", age: 1, fromBoardColor: "red", required: 5 },
          { type: "meld", card: "B024" },
        ];
      }
      if (requests.length === 7) {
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

    // Age 0 deck tile and City 6-slot card render cleanly.
    await expect(page.locator('[data-deck="0"]')).toContainText("×15");
    await expect(button("You · Athens").locator("[data-slot]")).toHaveCount(6);

    // 1. Showcase without dogma -> index 0
    await expect(button("Showcase")).toBeEnabled();
    await button("Showcase").click();
    await expect(dialog).toContainText("Age 8 face down · Value 11 face up");
    await expect(button("Showcase with dogma")).toHaveCount(0);
    await page.screenshot({ path: `.data/showcase-${width}.png` });
    await button("Showcase without dogma").click();

    // 2. Museum modal -> Meld from Museum -> index 0
    await expect(button("Museum · 1").last()).toBeVisible();
    await button("Museum · 1").click();
    await expect(dialog).toContainText("4 museum markers left");
    await dialog.getByRole("button", { name: /Battleship Yamato/ }).click();
    await button("Meld from Museum").click();

    // 3. Endorse + Auspice inside Card Details -> submit Endorse (index 1) then Auspice (index 2)
    await button(`You · ${catalog.cards[dogma].name}`).click();
    await expect(button("Activate dogma")).toBeEnabled();
    await expect(button("Activate with Auspice")).toBeEnabled();
    await expect(dialog.getByRole("heading", { name: "Endorse dogma" })).toBeVisible();
    await page.screenshot({ path: `.data/endorse-auspice-${width}.png` });
    await dialog.getByRole("button", { name: `Endorse with Athens Junk ${junk.name}` }).click();

    await button(`You · ${catalog.cards[dogma].name}`).click();
    await button("Activate with Auspice").click();

    // 4. Cross-board dogma on opponent's top card -> index 4
    await button(`Atlas · ${catalog.cards[oppBlue].name}`).click();
    await button("Activate Atlas’s dogma").click();

    // 5. Decrees modal: shows Atlas holding War (Return) + Trade available (Issue) -> submit Trade (index 6)
    await button("Issue Decree").click();
    await expect(dialog.locator('[data-decree="figures-war"]')).toContainText("Atlas");
    await expect(button("Return War Decree")).toBeEnabled();
    await expect(button("Issue Trade Decree")).toBeEnabled();
    await page.screenshot({ path: `.data/decrees-${width}.png` });
    await button("Issue Trade Decree").click();

    // 6. Shared opponent hand (F074) -> Meld from Atlas's hand -> index 8
    await button("Shared hand · 1").click();
    await dialog.getByRole("button", { name: new RegExp(catalog.cards.B024.name) }).click();
    await button("Meld from Atlas’s hand").click();

    // 7. Showcase with dogma -> index 1
    await expect(button("Showcase")).toBeEnabled();
    await button("Showcase").click();
    await expect(button("Showcase without dogma")).toBeVisible();
    await button("Showcase with dogma").click();

    await expect.poll(() => requests).toEqual([0, 0, 1, 2, 4, 6, 8, 1]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}
