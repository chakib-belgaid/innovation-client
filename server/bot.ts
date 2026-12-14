import { type Action, type Catalog, type Snapshot, board, icons, opponents } from "../src/model";

// Only use the engine's projection for the acting seat, including public icon counts.
export function choose(s: Snapshot, c: Catalog, random = Math.random) {
  const { legalActions: actions, view: v } = s;
  const seat = v.viewer;
  const answer = actions.find((a) => a.type === "answer");
  if (answer) {
    const q = answer.choice;
    const ids = q.options.filter((o) => o.enabled).map((o) => o.id);
    const optional = /splay|score|achieve|meld|tuck|draw/.test(q.prompt);
    const n = Math.min(q.max, Math.max(q.min, optional ? 1 : 0));
    const selected = ids.includes("yes") && q.max === 1 ? ["yes"] : ids.slice(0, n);
    return { index: actions.indexOf(answer), selected };
  }
  const mine = icons(v, seat, c);
  const others = opponents(v).map((s) => icons(v, s, c));
  function weight(a: Action): number {
    if (a.type === "achieve") return 100 + a.age;
    if (a.type === "draw") return 4 + random() * 5;
    if (a.type === "answer") return 0;
    if (a.type === "showcase") return a.dogma ? 2 : 1;
    if (a.type === "decree") return 14 + random() * 6;
    const card = c.cards[a.card];
    const top = board(v, seat, card.color).cards?.at(-1);
    if (a.type === "dogma") {
      const feature = a.auspice ? "person" : card.featured;
      const ahead = feature && others.some((theirs) => (mine[feature] ?? 0) > (theirs[feature] ?? 0));
      const useless = !ahead && card.effects.every((e) => e.kind === "demand");
      if (useless) return 0;
      const useful = card.effects.some((e) => /score|achieve|draw and meld/i.test(e.text));
      return (
        random() * 8 +
        (ahead ? 1 : 0) +
        (useful ? 1 : 0) +
        (ahead && a.auspice ? 1 : 0) -
        (a.endorseJunkCard ? 2 : 0) -
        (a.parley ? 2 : 0)
      );
    }
    const gain = top ? card.value - c.cards[top].value : 2;
    return 4 + Math.min(3, gain) * 2 + random() * 4;
  }
  const weights = actions.map(weight);
  return { index: weights.indexOf(Math.max(...weights)), selected: undefined };
}
