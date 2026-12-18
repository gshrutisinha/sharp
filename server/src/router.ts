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
