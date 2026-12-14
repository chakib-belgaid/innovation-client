import {
  type Catalog,
  type Extension,
  type Game,
  type Seat,
  type SeatActionCounts,
  type View,
  achievementCount,
  achievements,
  board,
  bonusPoints,
  cityAchievements,
  colors,
  figureAchievements,
  heldDecrees,
  icons,
  nameOf,
  pile,
  promptName,
  scorePoints,
  seatOrder,
} from "./model";

export type OutcomeKind = "win" | "loss" | "draw";
export type OutcomeInfo = {
  kind: OutcomeKind;
  sharedWin: boolean;
  eliminated: boolean;
};

export type VictoryReason = {
  label: string;
  detail: string;
};

export type AchievementBreakdown = {
  total: number;
  standardAges: number[];
  specialIds: string[];
  specialNames: string[];
  cityCount: number;
  museumCount: number;
  decreeCount: number;
  figureCount: number;
};

export type SymbolTotal = {
  icon: string;
  count: number;
};

export type PlayerStanding = {
  seat: Seat;
  name: string;
  rank: number;
  isViewer: boolean;
  isWinner: boolean;
  eliminated: boolean;
  achievements: AchievementBreakdown;
  points: number | null;
  scoreCards: number;
  bonusPoints: number;
  actions: SeatActionCounts;
  totalActions: number;
  boardCards: number;
  highestAge: number;
  splayedColors: number;
  icons: Record<string, number>;
  topSymbols: SymbolTotal[];
  totalSymbols: number;
  dominantSymbol: SymbolTotal | null;
};

export type MatchOverview = {
  turns: number;
  moves: number;
  highestAge: number;
  duration: string | null;
  target: number;
  extensions: Extension[];
  playerCount: number;
};

export type PartyHighlight = {
  id: "top-scorer" | "most-dogmas" | "largest-board" | "dominant-symbol";
  label: string;
  seat: Seat;
  playerName: string;
  value: string;
  icon?: string;
};

export type EndgameReport = {
  outcome: OutcomeInfo;
  reason: VictoryReason;
  winners: { seat: Seat; name: string }[];
  overview: MatchOverview;
  standings: PlayerStanding[];
  highlights: PartyHighlight[];
};

function emptyActions(): SeatActionCounts {
  return { draws: 0, melds: 0, dogmas: 0, achieves: 0, showcases: 0, decrees: 0 };
}

export function classifyOutcome(view: View): OutcomeInfo {
  const winners = view.status.winners ?? [];
  const eliminated = Boolean(view.store.eliminated?.includes(view.viewer));
  if (winners.length === 0) {
    return { kind: "draw", sharedWin: false, eliminated };
  }
  if (winners.includes(view.viewer)) {
    return { kind: "win", sharedWin: winners.length > 1, eliminated };
  }
  return { kind: "loss", sharedWin: false, eliminated };
}

export function formatVictoryReason(
  reason: string | null | undefined,
  catalog?: Catalog,
  outcomeKind?: OutcomeKind,
): VictoryReason {
  const raw = reason?.trim();
  if (!raw) {
    return { label: "Match complete", detail: "The match has concluded." };
  }
  const normalized = raw.toLowerCase();
  if (normalized === "achievements" || normalized === "achievement") {
    return {
      label: "Achievement victory",
      detail: "Reached the target number of achievements.",
    };
  }
  if (
    normalized === "score" ||
    normalized === "highest_score" ||
    normalized === "score_tiebreaker" ||
    normalized === "deck_exhaustion" ||
    normalized === "deck_exhausted" ||
    normalized === "deck_empty" ||
    normalized === "draw_beyond_11"
  ) {
    if (outcomeKind === "draw") {
      return {
        label: "Tied score finish",
        detail: "Supply ran out beyond Age 11; players tied on score and achievements.",
      };
    }
    return {
      label: "Score victory",
      detail: "Supply ran out beyond Age 11; decided by highest score.",
    };
  }
  if (normalized === "dogma" || normalized === "card_effect" || normalized === "card") {
    return {
      label: "Card effect victory",
      detail: "Won directly through a card ability.",
    };
  }
  if (normalized === "elimination" || normalized === "last_standing" || normalized === "last_player") {
    return {
      label: "Last player standing",
      detail: "All opposing players were eliminated.",
    };
  }
  if (normalized === "draw" || normalized === "tie") {
    return {
      label: "Tied finish",
      detail: "The match ended in a draw with no tiebreaker winner.",
    };
  }
  const cards = catalog?.cards;
  if (cards) {
    const candidates = [raw, raw.split(".")[0], raw.split(":").at(-1) ?? ""].filter(Boolean);
    for (const candidate of candidates) {
      const card = cards[candidate];
      if (card) {
        const cardAge = card.age ?? card.value;
        return {
          label: `${card.name} victory`,
          detail: `Won via ${card.name} (Age ${cardAge}).`,
        };
      }
    }
  }
  const label = promptName(raw);
  return {
    label,
    detail: `Match ended by ${label.toLowerCase()}.`,
  };
}

export function formatDuration(
  startedAt: number | null | undefined,
  finishedAt: number | null | undefined,
): string | null {
  if (
    !startedAt ||
    !finishedAt ||
    !Number.isFinite(startedAt) ||
    !Number.isFinite(finishedAt) ||
    finishedAt < startedAt
  ) {
    return null;
  }
  const totalSeconds = Math.max(0, Math.round((finishedAt - startedAt) / 1000));
  if (totalSeconds < 60) {
    return `${totalSeconds}s`;
  }
  if (totalSeconds < 3600) {
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
  }
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  return `${hours}h ${String(minutes).padStart(2, "0")}m`;
}

export function inferActionsFromHistory(game: Game): Partial<Record<Seat, SeatActionCounts>> {
  const seats = game.view.seats;
  const counts: Partial<Record<Seat, SeatActionCounts>> = {};
  for (const seat of seats) counts[seat] = emptyActions();
  // Match longest display names first so "Mia Rose" never matches "Mia".
  const ordered = [...seats].sort((a, b) => nameOf(game, b).length - nameOf(game, a).length);
  for (const line of game.history ?? []) {
    const actor = ordered.find((seat) => line.startsWith(`${nameOf(game, seat)} `));
    if (!actor) continue;
    const entry = counts[actor];
    if (!entry) continue;
    const rest = line.slice(nameOf(game, actor).length + 1);
    if (rest.startsWith("drew ")) entry.draws += 1;
    else if (rest.startsWith("melded ")) entry.melds += 1;
    else if (rest.startsWith("activated ")) entry.dogmas += 1;
    else if (rest.startsWith("claimed ")) entry.achieves += 1;
    else if (rest.startsWith("showcased ") || rest.startsWith("resolved Showcase")) entry.showcases += 1;
    else if ((rest.startsWith("issued ") || rest.startsWith("returned ")) && rest.includes("Decree")) {
      entry.decrees += 1;
    }
  }
  return counts;
}

function sumActions(a: SeatActionCounts): number {
  return a.draws + a.melds + a.dogmas + a.achieves + a.showcases + a.decrees;
}

function seatAchievementBreakdown(view: View, seat: Seat, catalog: Catalog): AchievementBreakdown {
  const standardAges: number[] = [];
  for (const p of achievements(view, seat)) {
    if (p.key === undefined || p.key.trim() === "") continue;
    const age = Number(p.key);
    if (Number.isFinite(age)) {
      for (let i = 0; i < p.count; i++) standardAges.push(age);
    }
  }
  standardAges.sort((a, b) => a - b);
  const specialIds = [...(view.store.specials?.[seat] ?? [])];
  const specialNames = specialIds.map((id) => catalog.special?.[id]?.name ?? promptName(id));
  const cityCount = cityAchievements(view, seat, catalog);
  const museumCount = view.store.claimedMuseums?.[seat]?.length ?? 0;
  const decreeCount = heldDecrees(view, seat);
  const figureCount = figureAchievements(view, seat, catalog);
  const total = achievementCount(view, seat, catalog);
  return {
    total,
    standardAges,
    specialIds,
    specialNames,
    cityCount,
    museumCount,
    decreeCount,
    figureCount,
  };
}

export function buildEndgameReport(game: Game, catalog: Catalog): EndgameReport {
  const v = game.view;
  // A spectator neither won nor lost, so the result reads as neutral.
  const outcome: OutcomeInfo = game.spectator
    ? { kind: "draw", sharedWin: false, eliminated: false }
    : classifyOutcome(v);
  const reason = formatVictoryReason(v.status.reason, catalog, outcome.kind);
  const winners = (v.status.winners ?? []).map((seat) => ({ seat, name: nameOf(game, seat) }));
  const inferred = inferActionsFromHistory(game);

  const rawStandings: Omit<PlayerStanding, "rank">[] = v.seats.map((seat) => {
    const summarySeat = game.summary?.seats?.[seat];
    const isViewer = !game.spectator && seat === v.viewer;
    const isWinner = (v.status.winners ?? []).includes(seat);
    const eliminated = Boolean(v.store.eliminated?.includes(seat));
    const points =
      typeof summarySeat?.points === "number" ? summarySeat.points : scorePoints(v, seat, catalog);
    const scoreCards = summarySeat?.scoreCards ?? pile(v, "score", seat).count;
    const bonus = summarySeat?.bonusPoints ?? bonusPoints(v, seat, catalog);
    const actions: SeatActionCounts = summarySeat?.actions
      ? { ...emptyActions(), ...summarySeat.actions }
      : { ...emptyActions(), ...inferred[seat] };

    let boardCards = 0;
    let highestAge = 0;
    let splayedColors = 0;
    for (const color of colors) {
      const stack = board(v, seat, color);
      boardCards += stack.count;
      if (stack.count > 0 && stack.attrs.splay && stack.attrs.splay !== "none") {
        splayedColors += 1;
      }
      const topId = stack.cards?.at(-1);
      if (topId) {
        const card = catalog.cards?.[topId];
        const age = card ? (card.age ?? card.value) : 0;
        if (age > highestAge) highestAge = age;
      }
    }

    const seatIcons = icons(v, seat, catalog);
    const symbolEntries: SymbolTotal[] = Object.entries(seatIcons)
      .filter(([icon, count]) => icon !== "bonus" && count > 0)
      .map(([icon, count]) => ({ icon, count }))
      .sort((a, b) => b.count - a.count || a.icon.localeCompare(b.icon));
    const totalSymbols = symbolEntries.reduce((sum, item) => sum + item.count, 0);

    return {
      seat,
      name: nameOf(game, seat),
      isViewer,
      isWinner,
      eliminated,
      achievements: seatAchievementBreakdown(v, seat, catalog),
      points,
      scoreCards,
      bonusPoints: bonus,
      actions,
      totalActions: sumActions(actions),
      boardCards,
      highestAge,
      splayedColors,
      icons: seatIcons,
      topSymbols: symbolEntries.slice(0, 3),
      totalSymbols,
      dominantSymbol: symbolEntries[0] ?? null,
    };
  });

  const allHavePoints = rawStandings.every((s) => s.points !== null);
  const scoreValue = (s: Omit<PlayerStanding, "rank">) =>
    allHavePoints ? (s.points as number) : s.scoreCards;

  const scoreDecided =
    v.status.reason === "deck_exhaustion" ||
    v.status.reason === "deck_exhausted" ||
    v.status.reason === "score" ||
    v.status.reason === "highest_score";
  const compareCore = (a: Omit<PlayerStanding, "rank">, b: Omit<PlayerStanding, "rank">) =>
    Number(b.isWinner) - Number(a.isWinner) ||
    (scoreDecided
      ? scoreValue(b) - scoreValue(a) || b.achievements.total - a.achievements.total
      : b.achievements.total - a.achievements.total || scoreValue(b) - scoreValue(a)) ||
    b.highestAge - a.highestAge ||
    b.boardCards - a.boardCards;

  rawStandings.sort(
    (a, b) => compareCore(a, b) || seatOrder.indexOf(a.seat) - seatOrder.indexOf(b.seat),
  );

  const standings: PlayerStanding[] = [];
  for (let i = 0; i < rawStandings.length; i++) {
    const prev = standings[i - 1];
    const current = rawStandings[i];
    const rank = prev && compareCore(prev, current) === 0 ? prev.rank : i + 1;
    standings.push({ ...current, rank });
  }

  const maxSeatAge = standings.reduce((max, s) => Math.max(max, s.highestAge), 0);
  const maxAchievedAge = standings.reduce(
    (max, s) => Math.max(max, s.achievements.standardAges.at(-1) ?? 0),
    0,
  );
  const overview: MatchOverview = {
    turns: v.store.turn.turnNumber,
    moves: game.moves ?? game.history.length,
    highestAge: Math.max(maxSeatAge, maxAchievedAge, 1),
    duration: formatDuration(game.summary?.startedAt, game.summary?.finishedAt),
    target: v.store.target,
    extensions: game.extensions ?? [],
    playerCount: v.seats.length,
  };

  const highlights: PartyHighlight[] = [];
  const pickBest = (metric: (s: PlayerStanding) => number): PlayerStanding | null => {
    let best: PlayerStanding | null = null;
    let bestVal = 0;
    for (const s of standings) {
      const val = metric(s);
      if (val > bestVal) {
        bestVal = val;
        best = s;
      }
    }
    return best;
  };

  const topScorer = pickBest((s) => (allHavePoints ? (s.points ?? 0) : s.scoreCards));
  if (topScorer) {
    highlights.push({
      id: "top-scorer",
      label: "Top Scorer",
      seat: topScorer.seat,
      playerName: topScorer.name,
      value: allHavePoints ? `${topScorer.points} pts` : `${topScorer.scoreCards} scored`,
    });
  }

  const mostDogmas = pickBest((s) => s.actions.dogmas);
  if (mostDogmas) {
    highlights.push({
      id: "most-dogmas",
      label: "Most Dogmas",
      seat: mostDogmas.seat,
      playerName: mostDogmas.name,
      value: `${mostDogmas.actions.dogmas} dogma${mostDogmas.actions.dogmas === 1 ? "" : "s"}`,
    });
  }

  const largestBoard = pickBest((s) => s.boardCards);
  if (largestBoard) {
    highlights.push({
      id: "largest-board",
      label: "Largest Board",
      seat: largestBoard.seat,
      playerName: largestBoard.name,
      value: `${largestBoard.boardCards} card${largestBoard.boardCards === 1 ? "" : "s"}`,
    });
  }

  const dominantPlayer = pickBest((s) => s.dominantSymbol?.count ?? 0);
  if (dominantPlayer?.dominantSymbol) {
    highlights.push({
      id: "dominant-symbol",
      label: "Dominant Symbol",
      seat: dominantPlayer.seat,
      playerName: dominantPlayer.name,
      value: `${dominantPlayer.dominantSymbol.count} ${promptName(dominantPlayer.dominantSymbol.icon)}`,
      icon: dominantPlayer.dominantSymbol.icon,
    });
  }

  return {
    outcome,
    reason,
    winners,
    overview,
    standings,
    highlights,
  };
}
