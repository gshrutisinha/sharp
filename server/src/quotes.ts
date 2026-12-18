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
