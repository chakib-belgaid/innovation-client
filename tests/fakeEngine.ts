import type { Seat, Snapshot } from "../src/model";

type PendingSpec = {
  seat: Seat;
  prompt: string;
  options: string[];
  min: number;
  max: number;
};

type Match = {
  seats: Seat[];
  codes: Record<string, Seat>;
  hands: Record<string, string[]>;
  scores: Record<string, string[]>;
  active: number;
  version: number;
  seq: number;
  drawn: number;
  boards: Record<string, string[]>;
  committed: Record<string, boolean>;
  pending?: PendingSpec | null;
};

/**
 * A stand-in for the engine HTTP API with the same seat tokens and per-seat projections.
 * Each turn has one action: draw a card, which only its owner can see. Ten draws end the game.
 * With an opening, every seat first melds one of two cards in secret, as in the real setup.
 */
export function fakeEngine({ opening = false } = {}) {
  const matches = new Map<string, Match>();
  const tokens = new Map<string, { matchId: string; seat: Seat }>();
  const failures = new Map<string, { status: number; code: string }>();
  const seatFailures = new Map<string, { status: number; code: string }>();
  const reads = new Map<string, number>();
  const created = new Map<string, unknown>();
  let beforeResponse:
    | ((info: { matchId: string; seat: Seat; kind: "read" | "command" }) => Promise<void> | void)
    | null = null;
  const random = () => crypto.randomUUID().replaceAll("-", "");
  // Each committed action and the position after it, for watching a finished match back.
  const steps = new Map<string, { seat: Seat | null; action: unknown; position: Match }[]>();
  const record = (matchId: string, seat: Seat | null, action: unknown) => {
    const position = structuredClone(matches.get(matchId) as Match);
    steps.set(matchId, [...(steps.get(matchId) ?? []), { seat, action, position }]);
  };
  function snapshot(matchId: string, viewer: Seat, m = matches.get(matchId) as Match): Snapshot {
    const finished = m.drawn >= 10;
    const setup = m.seats.some((seat) => !m.committed[seat]);
    const mine = !finished && !setup && m.seats[m.active] === viewer;
    const pend = !finished ? (m.pending ?? null) : null;
    const legalActions: Snapshot["legalActions"] = pend
      ? pend.seat === viewer
        ? [
            {
              type: "answer",
              choice: {
                prompt: pend.prompt,
                min: pend.min,
                max: pend.max,
                ordered: false,
                options: pend.options.map((id) => ({ id, enabled: true })),
              },
            },
          ]
        : []
      : setup
        ? m.committed[viewer]
          ? []
          : m.hands[viewer].map((card) => ({ type: "initial_meld", card }))
        : mine
          ? [{ type: "draw", age: 1 }]
          : [];
    return {
      version: m.version,
      streamSeq: m.seq,
      resolution: pend ? { resolutionId: "res_fake", choiceIndex: 0 } : null,
      legalActions,
      view: {
        matchId,
        viewer,
        seats: m.seats,
        pending: pend ? { own: pend.seat === viewer, seat: pend.seat, prompt: pend.prompt } : null,
        status: { finished, winners: finished ? [m.seats[0]] : [], reason: finished ? "score" : null },
        piles: m.seats.flatMap((seat) => [
          {
            zone: "hand",
            seat,
            count: m.hands[seat].length,
            ...(seat === viewer ? { cards: m.hands[seat] } : {}),
            attrs: {},
          },
          ...(m.scores[seat]?.length
            ? [
                {
                  zone: "score",
                  seat,
                  count: m.scores[seat].length,
                  ...(seat === viewer ? { cards: m.scores[seat] } : {}),
                  attrs: {},
                },
              ]
            : []),
          ...(setup || !m.boards[seat].length
            ? []
            : [{ zone: "board", seat, key: "red", count: 1, cards: m.boards[seat], attrs: {} }]),
        ]),
        store: {
          turn: {
            phase: setup ? "setup" : "playing",
            active: m.active,
            actionsRemaining: 1,
            turnNumber: m.drawn + 1,
          },
          target: 6,
          specials: { you: [], bot: [] },
          specialPool: [],
          meldCommitted: m.committed as Snapshot["view"]["store"]["meldCommitted"],
        },
      },
    };
  }
  /** What a spectator sees: no hand or score cards, no actions, and no viewer. */
  function publicSnapshot(matchId: string) {
    const m = matches.get(matchId) as Match;
    const seen = snapshot(matchId, m.seats[0]);
    return {
      ...seen,
      streamSeq: m.version,
      legalActions: [],
      resolution: null,
      view: {
        ...seen.view,
        viewer: null,
        pending: seen.view.pending ? { ...seen.view.pending, own: false } : null,
        piles: seen.view.piles.map(({ cards, ...pile }) =>
          pile.zone === "hand" || pile.zone === "score" ? pile : { ...pile, cards },
        ),
      },
    };
  }
  const fail = (status: number, code: string) => Response.json({ error: { code } }, { status });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const parts = new URL(req.url).pathname.split("/").filter(Boolean);
      if (parts[0] !== "matches") return fail(404, "NOT_FOUND");
      const body = req.method === "POST" ? await req.json() : null;
      if (parts.length === 1) {
        const matchId = random();
        created.set(matchId, body);
        const codes = Object.fromEntries(body.seats.map((seat: Seat) => [random(), seat]));
        let dealt = 20;
        const deal = () => `B${String(++dealt).padStart(3, "0")}`;
        const hands = Object.fromEntries(
          body.seats.map((seat: Seat) => [seat, opening ? [deal(), deal()] : []]),
        );
        matches.set(matchId, {
          seats: body.seats,
          codes,
          hands,
          scores: Object.fromEntries(body.seats.map((seat: Seat) => [seat, []])),
          active: 0,
          version: 1,
          seq: 1,
          drawn: 0,
          boards: Object.fromEntries(body.seats.map((seat: Seat) => [seat, []])),
          committed: Object.fromEntries(body.seats.map((seat: Seat) => [seat, !opening])),
        });
        record(matchId, null, null);
        const joinCodes = Object.fromEntries(Object.entries(codes).map(([code, seat]) => [seat, code]));
        return Response.json({ matchId, joinCodes });
      }
      const match = matches.get(parts[1]);
      if (!match) return fail(404, "NO_MATCH");
      const forced = failures.get(parts[1]);
      if (forced && parts[2] !== "join") return fail(forced.status, forced.code);
      if (parts[2] === "join") {
        const seat = match.codes[body.joinCode];
        if (!seat) return fail(403, "BAD_CODE");
        delete match.codes[body.joinCode];
        const token = random();
        tokens.set(token, { matchId: parts[1], seat });
        return Response.json({ token });
      }
      const auth = tokens.get(req.headers.get("authorization")?.slice(7) ?? "");
      if (!auth || auth.matchId !== parts[1]) return fail(401, "UNAUTHORIZED");
      const seatFailure = seatFailures.get(`${parts[1]}:${auth.seat}`);
      if (seatFailure && parts.length === 2) return fail(seatFailure.status, seatFailure.code);
      if (parts[2] === "public") return Response.json(publicSnapshot(parts[1]));
      if (parts[2] === "replay" && parts.length === 3) {
        if (match.drawn < 10) return fail(409, "MATCH_NOT_FINISHED");
        const cfg = created.get(parts[1]) as
          | { plugins?: string[]; preset?: unknown; config?: unknown }
          | undefined;
        return Response.json({
          matchId: parts[1],
          rulesetHash: "fake_ruleset_hash_v1",
          plugins: cfg?.plugins ?? ["base"],
          preset: cfg?.preset ?? null,
          config: cfg?.config ?? null,
          seats: match.seats,
          seed: "00112233445566778899aabbccddeeff",
          version: match.version,
          status: { finished: true, winners: [match.seats[0]], reason: "score" },
          finalStateHash: "fake_final_hash_v1",
          commands: (steps.get(parts[1]) ?? [])
            .filter((s) => s.seat !== null && s.action !== null)
            .map((s, idx) => ({
              seq: idx + 1,
              commandId: `cmd_${idx + 1}`,
              seat: s.seat,
              action: s.action,
              answers: [],
              stateHashAfter: `hash_${idx + 1}`,
            })),
        });
      }
      if (parts[2] === "replay" && parts[3] === "frames") {
        if (match.drawn < 10) return fail(409, "MATCH_NOT_FINISHED");
        return Response.json({
          matchId: parts[1],
          viewer: auth.seat,
          frames: (steps.get(parts[1]) ?? []).map(({ seat, action, position }, seq) => ({
            seq,
            seat,
            action,
            view: snapshot(parts[1], auth.seat, position).view,
          })),
        });
      }
      if (parts.length === 2) reads.set(parts[1], (reads.get(parts[1]) ?? 0) + 1);
      if (parts[2] === "commands" && body.action?.type === "initial_meld") {
        const hand = match.hands[auth.seat];
        if (match.committed[auth.seat] || !hand.includes(body.action.card))
          return fail(409, "NOT_ALLOWED");
        match.hands[auth.seat] = hand.filter((card) => card !== body.action.card);
        match.boards[auth.seat].push(body.action.card);
        match.committed[auth.seat] = true;
        match.version++;
        match.seq++;
        record(parts[1], auth.seat, body.action);
      } else if (parts[2] === "commands" && match.pending && body.resolutionId === "res_fake") {
        if (match.pending.seat !== auth.seat) return fail(409, "NOT_YOUR_TURN");
        match.pending = null;
        match.version++;
        match.seq++;
        // An answer completes the command it belongs to, as in the engine.
        const last = steps.get(parts[1])?.at(-1);
        if (last) last.position = structuredClone(match);
      } else if (parts[2] === "commands") {
        if (match.seats[match.active] !== auth.seat || match.drawn >= 10)
          return fail(409, "NOT_YOUR_TURN");
        if (body.expectedVersion !== match.version) return fail(409, "STALE_VERSION");
        match.hands[auth.seat].push(`B${String(++match.drawn).padStart(3, "0")}`);
        match.active = (match.active + 1) % match.seats.length;
        match.version++;
        match.seq++;
        record(parts[1], auth.seat, body.action);
      }
      if (beforeResponse) {
        await beforeResponse({
          matchId: parts[1],
          seat: auth.seat,
          kind: parts[2] === "commands" ? "command" : "read",
        });
      }
      return Response.json(snapshot(parts[1], auth.seat));
    },
  });
  return {
    url: server.url.origin,
    setFailure: (matchId: string, failure: { status: number; code: string } | null) => {
      if (failure) failures.set(matchId, failure);
      else failures.delete(matchId);
    },
    setSeatFailure: (matchId: string, seat: Seat, failure: { status: number; code: string } | null) => {
      const key = `${matchId}:${seat}`;
      if (failure) seatFailures.set(key, failure);
      else seatFailures.delete(key);
    },
    setScores: (matchId: string, scores: Partial<Record<Seat, string[]>>) => {
      const match = matches.get(matchId);
      if (!match) return;
      for (const [seat, cards] of Object.entries(scores)) {
        if (cards) match.scores[seat] = [...cards];
      }
    },
    getReads: (matchId: string) => reads.get(matchId) ?? 0,
    /** The body a match was created with, so tests can check the options sent to the engine. */
    getCreated: (matchId: string) => created.get(matchId),
    setBeforeResponse: (
      hook:
        | ((info: { matchId: string; seat: Seat; kind: "read" | "command" }) => Promise<void> | void)
        | null,
    ) => {
      beforeResponse = hook;
    },
    setPending: (matchId: string, pending: PendingSpec | null) => {
      const m = matches.get(matchId);
      if (m) m.pending = pending;
    },
    stop: () => server.stop(true),
  };
}
