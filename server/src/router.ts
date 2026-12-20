// The SHARP router's API and state, shared by the Node server (main.ts) and the Cloudflare Worker.
import { PublicKey } from "@solana/web3.js";
import { SharpClient, ONE, YES, NO, hubPda, type Book } from "../../shared/chain";
import type { Market } from "./catalog";
import { Keeper } from "./keeper";
import { getTops, lastRefresh, polyQuote, kalshiQuote, polyTokens, type RouteQuote, type Side } from "./quotes";
import { JUP, KALSHI, JUP_FEE, getJson } from "./venues";

/** where the router keeps its small amount of state (files in Node, Durable Object storage in the Worker) */
export interface Store {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  putHistory(h: Record<string, Pt[]>): Promise<void>;
  getHistory(): Promise<Record<string, Pt[]>>;
}

export type Pt = [number, number | null, number | null, number | null, number | null, number | null, number | null]; // t, yes: sharp poly kalshi, no: sharp poly kalshi
type Routed = { venue: "polymarket" | "kalshi"; market: string; orderId: number; shares: number; perShare: number; fee: number; venueMarket: string; at: number };
export type Reply = { status: number; body: unknown };

const r4 = (x: number | undefined) => (x === undefined ? null : Math.round(x * 1e4) / 1e4);

export function allIn(p: number | undefined, venue: "poly" | "kalshi" | "sharp") {
  if (p === undefined) return undefined;
  if (venue === "poly") return p * (1 + JUP_FEE);
  if (venue === "kalshi") return p * (1 + 0.07 * (1 - p)); // per-order fee, spread per share
  return p;
}

/** Best price SHARP can fill `side` at right now: the best resting order on the other side. */
function sharpTop(b: Book | undefined, side: Side, exclude?: string) {
  if (!b || b.status !== "open") return undefined;
  const opp = side === "yes" ? NO : YES;
  const os = b.orders.filter((o) => o.side === opp && o.owner !== exclude && o.shares > o.filled);
  if (!os.length) return undefined;
  const q = Math.max(...os.map((o) => o.price));
  return (ONE - q) / ONE;
}

function sharpQuote(b: Book | undefined, side: Side, stake: number, exclude?: string): RouteQuote | null {
  if (!b || b.status !== "open") return null;
  const opp = side === "yes" ? NO : YES;
  const levels = b.orders
    .filter((o) => o.side === opp && o.owner !== exclude && o.shares > o.filled)
    .map((o) => [(ONE - o.price) / ONE, o.shares - o.filled] as [number, number])
    .sort((a, c) => a[0] - c[0]);
  let left = stake;
  let shares = 0;
  let spent = 0;
  for (const [p, size] of levels) {
    const n = Math.min(size, Math.floor(left / p + 1e-9));
    if (n <= 0) break;
    shares += n;
    spent += n * p;
    left -= n * p;
    if (n < size) break;
  }
  if (!shares) return null;
  return { venue: "sharp", shares, avgPrice: spent / shares, fee: 0, total: spent, perShare: spent / shares, executable: true, note: "Matched inside MagicBlock's private rollup · no fee" };
}

export class SharpRouter {
  keeper: Keeper;
  history: Record<string, Pt[]> = {};
  routed: Record<string, Routed[]> = {};
  maxHistory = 3000;
  private deskBusy: Promise<unknown> = Promise.resolve();

  constructor(
    public client: SharpClient,
    public markets: Market[],
    public store: Store,
  ) {
    this.keeper = new Keeper(client, () => this.markets);
  }

  async init() {
    this.history = await this.store.getHistory();
    this.routed = (await this.store.get<Record<string, Routed[]>>("routed")) ?? {};
  }

  byId() {
    return new Map(this.markets.map((m) => [m.id, m]));
  }

  marketView(m: Market) {
    const t = getTops(m.id);
    const b = this.keeper.books.get(m.id);
    const side = (s: Side) => {
      const poly = t?.[s].poly;
      const kalshi = t?.[s].kalshi;
      const sharp = sharpTop(b, s);
      const all = { sharp: allIn(sharp, "sharp"), polymarket: allIn(poly, "poly"), kalshi: allIn(kalshi, "kalshi") };
      const best = (Object.entries(all).filter(([, v]) => v !== undefined) as [string, number][]).sort((a, c) => a[1] - c[1])[0];
      return { sharp, polymarket: poly, kalshi, allIn: all, best: best?.[0] ?? null };
    };
    const s = this.keeper.settled.get(m.id);
    return {
      ...m,
      yesSide: side("yes"),
      noSide: side("no"),
      book: b ? { status: b.status, outcome: b.outcome === YES ? "yes" : b.outcome === NO ? "no" : null, volume: b.volume, resultKey: b.resultKey, mirrored: b.mirrored } : null,
      settledAt: s?.at ?? null,
    };
  }

  /** one point per market per price refresh, kept for the charts */
  async recordHistory() {
    const t = Math.floor(Date.now() / 1000);
    for (const m of this.markets) {
      const v = this.marketView(m);
      const y = v.yesSide.allIn;
      const n = v.noSide.allIn;
      if (y.polymarket === undefined && y.kalshi === undefined) continue;
      const arr = (this.history[m.id] ??= []);
      arr.push([t, r4(y.sharp), r4(y.polymarket), r4(y.kalshi), r4(n.sharp), r4(n.polymarket), r4(n.kalshi)]);
      if (arr.length > this.maxHistory) arr.splice(0, arr.length - this.maxHistory);
    }
    await this.store.putHistory(this.history);
  }

  /**
   * Load the last 7 days of hourly prices from both venues into the chart history (once per market).
   * Polymarket's history is its traded price, Kalshi's is the ask; both get each venue's fee added, like live prices.
   */
  async backfill(m: Market) {
    const now = Math.floor(Date.now() / 1000);
    const from = now - 7 * 86400;
    const rows = new Map<number, Pt>();
    const row = (t: number) => {
      const h = Math.floor(t / 3600) * 3600;
      if (!rows.has(h)) rows.set(h, [h, null, null, null, null, null, null]);
      return rows.get(h)!;
    };
    let tokens = polyTokens.get(m.poly.yes);
    if (!tokens) {
      const pm = await getJson(`${JUP}/markets/${m.poly.yes}`, 1).catch(() => null);
      if (pm?.clobTokenIds?.length === 2) polyTokens.set(m.poly.yes, (tokens = pm.clobTokenIds));
    }
    if (tokens) {
      const d = await getJson(`https://data-api.polymarket.com/v2/prices-history?tokenId=${tokens[0]}&start=${from}&end=${now}&bucketSeconds=3600&limit=200`, 1).catch(() => null);
      for (const x of d?.data ?? []) {
        if (!(x.price > 0 && x.price < 1)) continue;
        const r = row(x.timestamp);
        r[2] = r4(allIn(x.price, "poly"));
        // the NO side is the other half of the same market
        if (m.poly.noIsBuyNo || m.poly.no === m.poly.yes) r[5] = r4(allIn(1 - x.price, "poly"));
      }
    }
    const series = m.kalshi.yes.split("-")[0];
    const k = await getJson(`${KALSHI}/series/${series}/markets/${m.kalshi.yes}/candlesticks?start_ts=${from}&end_ts=${now}&period_interval=60`, 1).catch(() => null);
    for (const c of k?.candlesticks ?? []) {
      const ask = Number(c.yes_ask?.close_dollars);
      const bid = Number(c.yes_bid?.close_dollars);
      const r = row(c.end_period_ts);
      if (ask > 0 && ask < 1) r[3] = r4(allIn(ask, "kalshi"));
      if (m.kalshi.noIsNo && bid > 0 && bid < 1) r[6] = r4(allIn(1 - bid, "kalshi"));
    }
    const existing = this.history[m.id] ?? [];
    const first = existing[0]?.[0] ?? Infinity;
    const old = [...rows.values()].filter((r) => r[0] < first - 600 && (r[2] !== null || r[3] !== null)).sort((a, b) => a[0] - b[0]);
    this.history[m.id] = [...old, ...existing].slice(-this.maxHistory);
    return old.length;
  }

  /** best yes all-in price over the last points, for sparklines */
  spark(id: string) {
    return (this.history[id] ?? []).slice(-48).map((p) => {
      const xs = [p[1], p[2], p[3]].filter((x): x is number => x !== null);
      return xs.length ? Math.min(...xs) : null;
    });
  }

  // ---- venue desk (devnet stand-in for Polymarket / Kalshi execution) ----
  // The user rests an order in SHARP's book at the venue's live all-in price. The desk checks that price
  // against a fresh venue quote and takes the other side, so the bet fills exactly as it would on the
  // venue. On mainnet this step is a Jupiter Predict order (Polymarket) or a DFlow order (Kalshi).
  private async routeToVenue(body: any) {
    const m = this.byId().get(String(body.market));
    const side = body.side as Side;
    const venue = body.venue as "polymarket" | "kalshi";
    const user = new PublicKey(String(body.user)).toBase58();
    const orderId = Number(body.orderId);
    if (!m || (side !== "yes" && side !== "no") || (venue !== "polymarket" && venue !== "kalshi") || !Number.isInteger(orderId)) throw new Error("market, side, venue, user and orderId are required");
    const [book] = await this.client.fetchBooks([m.id]);
    if (!book || book.status !== "open") throw new Error("this market is not open");
    const o = book.orders.find((x) => x.id === orderId && x.owner === user && x.side === (side === "yes" ? YES : NO));
    if (!o || o.shares <= o.filled) throw new Error("order not found in the book (already filled or cancelled?)");
    const left = o.shares - o.filled;
    const stake = (left * o.price) / ONE;
    const q = venue === "polymarket" ? await polyQuote(m, side, stake * 1.05) : kalshiQuote(m, side, stake * 1.05);
    if (!q) throw new Error(`${venue} has no price for this side right now`);
    if (o.price / ONE + 0.0015 < q.perShare) throw new Error(`${venue} moved to $${q.perShare.toFixed(3)}; try again`);
    const t0 = Date.now();
    const opp = side === "yes" ? NO : YES;
    await this.client.sendEr([this.client.placeIx(m.id, opp, ONE - o.price, left, false), this.client.syncIx(m.id, new PublicKey(user))]);
    const r: Routed = { venue, market: m.id, orderId, shares: left, perShare: o.price / ONE, fee: q.fee * (left / q.shares), venueMarket: venue === "polymarket" ? (side === "yes" ? m.poly.yes : m.poly.no) : side === "yes" ? m.kalshi.yes : m.kalshi.no, at: Date.now() };
    (this.routed[user] ??= []).unshift(r);
    this.routed[user] = this.routed[user].slice(0, 64);
    await this.store.put("routed", this.routed);
    this.keeper.log(`desk: ${venue} fill ${left} ${side} ${m.id} @ $${r.perShare.toFixed(3)}`);
    return { ...r, ms: Date.now() - t0, mainnet: venue === "polymarket" ? `Jupiter Predict order on ${r.venueMarket}, paid in USDC` : `DFlow order on Kalshi ${r.venueMarket}` };
  }

  /** the HTTP API, independent of the server it runs in */
  async handle(method: string, url: URL, body: () => Promise<any>): Promise<Reply> {
    const p = url.pathname;
    try {
      if (p === "/api/markets") {
        const now = Date.now() / 1000;
        const list = this.markets.filter((m) => m.closesAt > now - 3 * 86400 || this.keeper.books.get(m.id)?.status === "open").map((m) => ({ ...this.marketView(m), spark: this.spark(m.id) }));
        return { status: 200, body: { updatedAt: lastRefresh, markets: list } };
      }
      if (p === "/api/quote") {
        const m = this.byId().get(url.searchParams.get("market") ?? "");
        const side = url.searchParams.get("side") as Side;
        const stake = Number(url.searchParams.get("stake"));
        const user = url.searchParams.get("user") ?? undefined;
        if (!m || (side !== "yes" && side !== "no") || !(stake > 0 && stake <= 100_000)) return { status: 400, body: { error: "market, side (yes|no) and stake are required" } };
        const b = this.keeper.books.get(m.id);
        const routes = [sharpQuote(b, side, stake, user), await polyQuote(m, side, stake), kalshiQuote(m, side, stake)].filter(Boolean) as RouteQuote[];
        routes.sort((a, c) => c.shares - a.shares || a.total - c.total);
        return { status: 200, body: { market: m.id, side, stake, routes, best: routes[0]?.venue ?? null } };
      }
      if (p === "/api/activity") {
        const ids = this.byId();
        return { status: 200, body: this.keeper.activity.map((a) => ({ ...a, question: ids.get(a.market)?.question, label: a.side === "yes" ? ids.get(a.market)?.yes : ids.get(a.market)?.no })) };
      }
      if (p === "/api/stats") {
        const hub = await this.client.base.getAccountInfo(hubPda()).catch(() => null);
        let volume = 0;
        let open = 0;
        for (const b of this.keeper.books.values()) {
          volume += b.volume;
          if (b.status === "open") open++;
        }
        return { status: 200, body: { books: this.keeper.books.size, openBooks: open, matchedShares: volume, markets: this.markets.length, hub: hubPda().toBase58(), hubDelegated: !!hub, pricesAt: lastRefresh } };
      }
      if (p === "/api/route" && method === "POST") {
        const b = await body();
        const run = this.deskBusy.then(() => this.routeToVenue(b));
        this.deskBusy = run.catch(() => undefined);
        try {
          return { status: 200, body: await run };
        } catch (e: any) {
          return { status: 400, body: { error: e.message } };
        }
      }
      if (p === "/api/routed") return { status: 200, body: this.routed[url.searchParams.get("user") ?? ""] ?? [] };
      if (p === "/api/history") {
        const id = url.searchParams.get("market") ?? "";
        return { status: 200, body: { market: id, points: this.history[id] ?? [] } };
      }
      if (p === "/api/health") return { status: 200, body: { ok: true, pricesAt: lastRefresh, books: this.keeper.books.size } };
      return { status: 404, body: { error: "not found" } };
    } catch (e: any) {
      return { status: 500, body: { error: e.message } };
    }
  }
}
