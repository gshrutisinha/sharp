// Live prices from both venues, normalised to "what does one share cost to BUY, fees included".
export const JUP = "https://api.jup.ag/prediction/v1";
export const KALSHI = "https://api.elections.kalshi.com/trade-api/v2";
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const JUP_KEY = (globalThis as any).process?.env?.JUP_API_KEY as string | undefined;

export async function getJson(url: string, tries = 3): Promise<any> {
  for (let i = 0; ; i++) {
    try {
      const headers: Record<string, string> = { "user-agent": "sharp-router" };
      if (JUP_KEY && url.startsWith(JUP)) headers["x-api-key"] = JUP_KEY;
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
      if (r.status === 429 && i < tries) {
        await sleep(2500 * (i + 1));
        continue;
      }
      if (!r.ok) throw new Error(`${r.status} ${url}`);
      return await r.json();
    } catch (e) {
      if (i >= tries) throw e;
      await sleep(1000 * (i + 1));
    }
  }
}

/** Jupiter's builder fee on Polymarket orders. */
export const JUP_FEE = 0.02;
/** Kalshi's trading fee per contract: ceil(0.07 × p × (1-p)), in dollars, rounded up to the cent. */
export const kalshiFee = (p: number) => Math.ceil(0.07 * p * (1 - p) * 100) / 100;

export interface Quote {
  /** price per share before fees, dollars */
  price: number;
  /** per-share cost including fees */
  allIn: number;
  fee: number;
  available: boolean;
  note?: string;
}
