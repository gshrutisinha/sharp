// Live top-of-book for every matched market, plus depth-aware quotes for a given stake.
import { JUP, KALSHI, JUP_FEE, getJson, kalshiFee, sleep } from "./venues";
import type { Market } from "./catalog";

export type Side = "yes" | "no";
export interface Top {
  poly?: number; // ask, dollars per share, before fees
  kalshi?: number;
}
export interface Tops {
  yes: Top;
  no: Top;
  polyStatus?: string;
}

const tops = new Map<string, Tops>();
export const getTops = (id: string) => tops.get(id);
export let lastRefresh = 0;

/** One unit of refresh work: one venue request. The Worker runs one per alarm; Node runs them all. */
export type Job = { kind: "league"; sub: string; start: number } | { kind: "event"; id: string } | { kind: "kalshi"; series: string; cursor: string };
export interface Acc {
  want: Set<string>;
  jup: Map<string, any>;
  kalshi: Map<string, any>;
}

export function planRefresh(markets: Market[]): { jobs: Job[]; acc: Acc } {
  const leagues = [...new Set(markets.filter((m) => ["NBA", "NFL", "NHL"].includes(m.group)).map((m) => m.group.toLowerCase()))];
  const jobs: Job[] = leagues.map((sub) => ({ kind: "league", sub, start: 0 }));
  for (const s of new Set(markets.map((m) => m.kalshi.event.split("-")[0]))) jobs.push({ kind: "kalshi", series: s, cursor: "" });
  return { jobs, acc: { want: new Set(markets.map((m) => m.poly.eventId)), jup: new Map(), kalshi: new Map() } };
}

/** Run one job; returns follow-up jobs (next page, or per-event fetches once the league pages are done). */
export async function runJob(job: Job, acc: Acc, markets: Market[], remaining: Job[]): Promise<Job[]> {
  if (job.kind === "league") {
    const d = await getJson(`${JUP}/events?category=sports&subcategory=${job.sub}&limit=50&start=${job.start}&includeMarkets=true`, 1);
    for (const e of d.data) if (acc.want.has(e.eventId)) acc.jup.set(e.eventId, e);
    if (d.pagination?.hasNext && job.start < 350) return [{ ...job, start: job.start + 50 }];
    // last league page: queue single-event fetches for anything the pages didn't cover
    if (!remaining.some((j) => j.kind === "league")) return [...acc.want].filter((id) => !acc.jup.has(id)).map((id) => ({ kind: "event" as const, id }));
    return [];
  }
  if (job.kind === "event") {
    try {
      const d = await getJson(`${JUP}/events/${job.id}?includeMarkets=true`, 1);
      acc.jup.set(job.id, d.data ?? d);
    } catch {
      /* skip */
    }
    return [];
  }
  try {
    const d = await getJson(`${KALSHI}/events?series_ticker=${job.series}&with_nested_markets=true&status=open&limit=200${job.cursor ? `&cursor=${job.cursor}` : ""}`, 1);
    for (const e of d.events) for (const m of e.markets ?? []) acc.kalshi.set(m.ticker, m);
    if (d.cursor) return [{ ...job, cursor: d.cursor }];
  } catch {
    /* venue hiccup: keep last values */
  }
  return [];
}

/** Polymarket outcome token ids by Jupiter market id (for price history) */
export const polyTokens = new Map<string, string[]>();

export function finishRefresh(markets: Market[], acc: Acc) {
  const polyMarket = new Map<string, any>();
  for (const e of acc.jup.values())
    for (const m of e.markets ?? []) {
      polyMarket.set(m.marketId, m);
      if (Array.isArray(m.clobTokenIds) && m.clobTokenIds.length === 2) polyTokens.set(m.marketId, m.clobTokenIds);
    }
  const kalshiMarket = acc.kalshi;
  const num = (x: any) => (x === null || x === undefined || x === "" ? undefined : Number(x));
  for (const m of markets) {
    const t: Tops = { yes: {}, no: {} };
    const py = polyMarket.get(m.poly.yes);
    const pn = polyMarket.get(m.poly.no);
    if (py) {
      t.polyStatus = py.status;
      const yesAsk = py.pricing?.buyYesPriceUsd;
      t.yes.poly = yesAsk ? yesAsk / 1e6 : undefined;
      const noAsk = m.poly.noIsBuyNo ? py.pricing?.buyNoPriceUsd : pn?.pricing?.buyYesPriceUsd;
      t.no.poly = noAsk ? noAsk / 1e6 : undefined;
    }
    const ky = kalshiMarket.get(m.kalshi.yes);
    const kn = kalshiMarket.get(m.kalshi.no);
    if (ky) t.yes.kalshi = num(ky.yes_ask_dollars);
    if (m.kalshi.noIsNo) t.no.kalshi = ky ? num(ky.no_ask_dollars) : undefined;
    else if (kn) t.no.kalshi = num(kn.yes_ask_dollars);
    for (const s of ["yes", "no"] as const) {
      for (const v of ["poly", "kalshi"] as const) {
        const p = t[s][v];
        if (p !== undefined && !(p > 0 && p < 1)) delete t[s][v];
      }
    }
    const prev = tops.get(m.id);
    // keep a venue's last price if this pass couldn't reach it
    if (prev) {
      for (const s of ["yes", "no"] as const) {
        if (!py && prev[s].poly !== undefined) t[s].poly = prev[s].poly;
        if (!ky && prev[s].kalshi !== undefined) t[s].kalshi = prev[s].kalshi;
      }
    }
    tops.set(m.id, t);
  }
  lastRefresh = Date.now();
}

/** Node: the whole refresh in one go, paced under Jupiter's keyless rate limit. */
export async function refreshTops(markets: Market[]) {
  const { jobs, acc } = planRefresh(markets);
  while (jobs.length) {
    const j = jobs.shift()!;
    try {
      jobs.push(...(await runJob(j, acc, markets, jobs)));
    } catch {
      /* skip this page */
    }
    if (j.kind !== "kalshi") await sleep(2100);
  }
  finishRefresh(markets, acc);
}

export const exportTops = () => ({ at: lastRefresh, tops: [...tops.entries()] });
export function importTops(d: { at: number; tops: [string, Tops][] } | undefined) {
  if (!d) return;
  for (const [k, v] of d.tops) tops.set(k, v);
  lastRefresh = d.at;
}

/** Polymarket "fair" YES price: the middle of its YES and NO asks. */
export function fairYes(t: Tops | undefined): number | undefined {
  if (!t) return undefined;
  const y = t.yes.poly ?? t.yes.kalshi;
  const n = t.no.poly ?? t.no.kalshi;
  if (y === undefined || n === undefined) return undefined;
  return (y + (1 - n)) / 2;
}

// ── depth-aware quotes for one stake ──
export interface RouteQuote {
  venue: "sharp" | "polymarket" | "kalshi";
  shares: number;
  avgPrice: number; // before fees
  fee: number; // dollars, total
  total: number; // dollars spent
  perShare: number; // all-in
  executable: boolean;
  note: string;
}

const bookCache = new Map<string, { at: number; data: any }>();
async function cached(url: string, ttl = 15_000) {
  const c = bookCache.get(url);
  if (c && Date.now() - c.at < ttl) return c.data;
  const data = await getJson(url);
  bookCache.set(url, { at: Date.now(), data });
  return data;
}

/** Spend `stake` dollars walking ask levels [price, size]: whole shares only. */
export function walk(levels: [number, number][], stake: number, feeRate = 0, perShareFee?: (p: number) => number) {
  let left = stake;
  let shares = 0;
  let spent = 0;
  let fee = 0;
  for (const [p, size] of levels.sort((a, b) => a[0] - b[0])) {
    const unit = p + (perShareFee ? perShareFee(p) : p * feeRate);
    const n = Math.min(size, Math.floor(left / unit + 1e-9));
    if (n <= 0) break;
    shares += n;
    spent += n * p;
    fee += n * (unit - p);
    left -= n * unit;
    if (n < size) break;
  }
  return { shares, spent, fee };
}

export async function polyQuote(m: Market, side: Side, stake: number): Promise<RouteQuote | null> {
  // Jupiter's book: bids for YES and NO in cents. Buying YES fills against NO bids at 100 - p.
  const marketId = side === "yes" ? m.poly.yes : m.poly.no;
  const buyNoOfSame = side === "no" && m.poly.noIsBuyNo;
  try {
    const ob = await cached(`${JUP}/orderbook/${marketId}`);
    const opposite: [number, number][] = (buyNoOfSame ? ob.yes : ob.no) ?? [];
    const asks: [number, number][] = opposite.map(([c, s]: [number, number]) => [(100 - c) / 100, s]);
    const w = walk(asks, stake, JUP_FEE);
    if (!w.shares) return null;
    const total = w.spent + w.fee;
    return { venue: "polymarket", shares: w.shares, avgPrice: w.spent / w.shares, fee: w.fee, total, perShare: total / w.shares, executable: false, note: "Jupiter Predict · mainnet USDC · +2% fee" };
  } catch {
    return null;
  }
}

/** Kalshi: top of book from the public events feed (its order-book endpoint needs auth).
 *  Kalshi's fee is charged once per order: ceil(0.07 × contracts × p × (1 − p)) to the cent. */
export function kalshiQuote(m: Market, side: Side, stake: number): RouteQuote | null {
  const p = tops.get(m.id)?.[side].kalshi;
  if (!p) return null;
  const orderFee = (n: number) => Math.ceil(0.07 * n * p * (1 - p) * 100 - 1e-9) / 100;
  let shares = Math.floor(stake / (p * (1 + 0.07 * (1 - p))) + 1e-9);
  while (shares > 0 && shares * p + orderFee(shares) > stake + 1e-9) shares--;
  if (!shares) return null;
  const fee = orderFee(shares);
  const total = shares * p + fee;
  return { venue: "kalshi", shares, avgPrice: p, fee, total, perShare: total / shares, executable: false, note: "Kalshi via DFlow · top of book · needs a DFlow key" };
}
