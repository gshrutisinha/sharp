// Same question, two venues. Prices are the cost to buy one YES share, in dollars.
export type Pair = { name: string; poly: number; kalshi: number };

export const QUESTION = "2028 Democratic presidential nominee";

// Read from Jupiter Predict (Polymarket) and Kalshi's public API on 18 Dec 2026.
// Shown until the live read answers, and if it fails.
export const SNAPSHOT: Pair[] = [
  { name: "Kamala Harris", poly: 0.048, kalshi: 0.067 },
  { name: "Andy Beshear", poly: 0.037, kalshi: 0.048 },
  { name: "J.B. Pritzker", poly: 0.039, kalshi: 0.047 },
  { name: "Raphael Warnock", poly: 0.049, kalshi: 0.043 },
  { name: "Pete Buttigieg", poly: 0.091, kalshi: 0.082 },
  { name: "Jon Ossoff", poly: 0.228, kalshi: 0.24 },
  { name: "Josh Shapiro", poly: 0.058, kalshi: 0.055 },
  { name: "Gavin Newsom", poly: 0.132, kalshi: 0.13 },
];

export const gapPct = (p: Pair) => {
  const lo = Math.min(p.poly, p.kalshi);
  const hi = Math.max(p.poly, p.kalshi);
  return lo > 0 ? ((hi - lo) / lo) * 100 : 0;
};

export const cheaper = (p: Pair): "poly" | "kalshi" => (p.poly <= p.kalshi ? "poly" : "kalshi");

const lastWord = (s: string) => s.toLowerCase().replace(/[^a-z\s-]/g, "").trim().split(/\s+/).pop() ?? "";

// Live read through the dev proxy (and the worker in production).
/** Live: the SHARP router's 2028 nominee markets (Polymarket via Jupiter vs Kalshi). */
export async function fetchLive(signal?: AbortSignal): Promise<Pair[] | null> {
  try {
    const r = await fetch("/api/markets", { signal });
    if (!r.ok) return null;
    const d = await r.json();
    const pairs: Pair[] = d.markets
      .filter((m: any) => m.group === "2028" && m.yesSide?.polymarket > 0.02 && m.yesSide?.kalshi > 0.02)
      .map((m: any) => ({ name: m.question.replace(/ wins the 2028.*$/, ""), poly: m.yesSide.polymarket, kalshi: m.yesSide.kalshi }));
    pairs.sort((a, b) => gapPct(b) - gapPct(a));
    return pairs.length >= 4 ? pairs.slice(0, 10) : null;
  } catch {
    return null;
  }
}
