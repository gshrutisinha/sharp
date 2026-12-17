// Builds shared/markets.json: questions that trade on BOTH Polymarket (via Jupiter) and Kalshi,
// with the exact market on each side. Games are matched by team pair + date, nominees by
// name, the Fed by bracket. Run: npx tsx server/src/catalog.ts
import fs from "fs";
import { JUP, KALSHI, getJson, sleep } from "./venues";

export interface Market {
  id: string; // SHARP book id, <= 32 chars
  group: string; // "NBA" | "NFL" | "NHL" | "Fed" | "2028"
  question: string;
  yes: string; // label for YES
  no: string; // label for NO
  closesAt: number; // unix: bets close (game start / venue close)
  poly: { eventId: string; yes: string; no: string; yesIsBuyNo?: boolean; noIsBuyNo?: boolean };
  kalshi: { event: string; yes: string; no: string; yesIsNo?: boolean; noIsNo?: boolean };
  image?: string;
}

const ALIAS: Record<string, string> = { was: "wsh", wsh: "was", la: "lar", lar: "la", las: "vgk", vgk: "las", utah: "uta", uta: "utah", nop: "no", no: "nop", phx: "pho", pho: "phx", sas: "sa", sa: "sas", gsw: "gs", gs: "gsw", nyk: "ny", ny: "nyk", bkn: "bk", tb: "tbl", tbl: "tb", lv: "lvr", sj: "sjs", sjs: "sj", nj: "njd", njd: "nj", lak: "la", jax: "jac", jac: "jax", kc: "kan", ne: "nwe" };
const norm = (a: string) => a.toLowerCase();
const same = (a: string, b: string) => norm(a) === norm(b) || ALIAS[norm(a)] === norm(b);

async function jupLeague(sub: string): Promise<any[]> {
  const out: any[] = [];
  for (let start = 0; start < 400; start += 50) {
    const d = await getJson(`${JUP}/events?category=sports&subcategory=${sub}&limit=50&start=${start}&includeMarkets=true`);
    out.push(...d.data.filter((e: any) => e.subcategory === sub));
    if (!d.pagination?.hasNext) break;
    await sleep(2200);
  }
  return out;
}

async function games(): Promise<Market[]> {
  const leagues = [
    { sub: "nba", series: "KXNBAGAME", group: "NBA" },
    { sub: "nfl", series: "KXNFLGAME", group: "NFL" },
    { sub: "nhl", series: "KXNHLGAME", group: "NHL" },
  ];
  const now = Date.now() / 1000;
  const out: Market[] = [];
  for (const L of leagues) {
    const jev = await jupLeague(L.sub);
    await sleep(2200);
    const k = await getJson(`${KALSHI}/events?series_ticker=${L.series}&with_nested_markets=true&status=open&limit=200`);
    for (const e of jev) {
      const ms = (e.markets ?? []).filter((m: any) => m.sportsMarketType === "moneyline" && m.team?.abbreviation && m.status === "open");
      if (ms.length !== 2) continue;
      const start = Date.parse(e.metadata.closeTime) / 1000;
      if (!(start > now + 600)) continue; // started or about to
      const [a, b] = ms;
      const day = new Date((start - 6 * 3600) * 1000); // US evening games: date in US time
      const tag = `${String(day.getUTCMonth() + 1).padStart(2, "0")}${String(day.getUTCDate()).padStart(2, "0")}`;
      const ke = k.events.find((ev: any) => {
        const kms = ev.markets ?? [];
        if (kms.length !== 2) return false;
        const ab = kms.map((m: any) => m.ticker.split("-").pop());
        return ((same(ab[0], a.team.abbreviation) && same(ab[1], b.team.abbreviation)) || (same(ab[0], b.team.abbreviation) && same(ab[1], a.team.abbreviation))) && ev.event_ticker.includes(day.toISOString().slice(2, 4) + ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"][day.getUTCMonth()] + String(day.getUTCDate()).padStart(2, "0"));
      });
      if (!ke) continue;
      const kA = ke.markets.find((m: any) => same(m.ticker.split("-").pop(), a.team.abbreviation));
      const kB = ke.markets.find((m: any) => m !== kA);
      out.push({
        id: `${L.sub}-${norm(a.team.abbreviation)}-${norm(b.team.abbreviation)}-${tag}`,
        group: L.group,
        question: `${a.team.name} beat the ${b.team.name}?`,
        yes: a.team.name,
        no: b.team.name,
        closesAt: start,
        poly: { eventId: e.eventId, yes: a.marketId, no: b.marketId },
        kalshi: { event: ke.event_ticker, yes: kA.ticker, no: kB.ticker },
        image: e.metadata.imageUrl,
      });
    }
    await sleep(2200);
  }
  return out;
}

const NOMINEES: [string, string, string][] = [
  // [display, Polymarket name contains, Kalshi yes_sub_title contains]
  ["Jon Ossoff", "Ossoff", "Ossoff"],
  ["Gavin Newsom", "Newsom", "Newsom"],
  ["Pete Buttigieg", "Buttigieg", "Buttigieg"],
  ["Josh Shapiro", "Shapiro", "Shapiro"],
  ["Raphael Warnock", "Warnock", "Warnock"],
  ["Kamala Harris", "Kamala", "Harris"],
  ["J.B. Pritzker", "Pritzker", "Pritzker"],
  ["Andy Beshear", "Beshear", "Beshear"],
  ["Alexandria Ocasio-Cortez", "Ocasio", "Ocasio"],
];

async function nominees(): Promise<Market[]> {
  const j = await getJson(`${JUP}/events/search?query=${encodeURIComponent("Democratic Presidential Nominee 2028")}&includeMarkets=true&limit=5`);
  const ev = j.data.find((e: any) => /Democratic Presidential Nominee 2028/i.test(e.metadata.title));
  await sleep(1000);
  const k = await getJson(`${KALSHI}/events?series_ticker=KXPRESNOMD&with_nested_markets=true&limit=5`);
  const ke = k.events.find((e: any) => e.event_ticker === "KXPRESNOMD-28");
  if (!ev || !ke) return [];
  const out: Market[] = [];
  for (const [name, p, kk] of NOMINEES) {
    const pm = ev.markets.find((m: any) => m.title.includes(p) && m.status === "open");
    const km = ke.markets.find((m: any) => (m.yes_sub_title ?? "").includes(kk) && m.status === "active");
    if (!pm || !km) continue;
    const last = name.split(" ").pop()!.toLowerCase().replace(/[^a-z]/g, "");
    out.push({
      id: `dem28-${last}`,
      group: "2028",
      question: `${name} wins the 2028 Democratic nomination?`,
      yes: "Yes",
      no: "No",
      closesAt: Math.floor(Date.parse(ev.metadata.closeTime) / 1000) || 1857000000,
      poly: { eventId: ev.eventId, yes: pm.marketId, no: pm.marketId, noIsBuyNo: true },
      kalshi: { event: ke.event_ticker, yes: km.ticker, no: km.ticker, noIsNo: true },
    });
  }
  return out;
}

async function fed(): Promise<Market[]> {
  const j = await getJson(`${JUP}/events/search?query=${encodeURIComponent("Fed decision in January")}&includeMarkets=true&limit=3`);
  const ev = j.data.find((e: any) => /Fed Decision in January/i.test(e.metadata.title));
  await sleep(1000);
  const k = await getJson(`${KALSHI}/events/KXFEDDECISION-27JAN?with_nested_markets=true`);
  const kms = k.event?.markets ?? k.markets ?? [];
  if (!ev) return [];
  const pairs: [string, string, string, string][] = [
    ["fed-jan27-hold", "Fed holds rates in January?", "No change", "-H0"],
    ["fed-jan27-hike25", "Fed hikes 25 bps in January?", "25 bps increase", "-H25"],
  ];
  const out: Market[] = [];
  for (const [id, q, pt, ks] of pairs) {
    const pm = ev.markets.find((m: any) => m.title === pt);
    const km = kms.find((m: any) => m.ticker.endsWith(ks));
    if (!pm || !km) continue;
    out.push({
      id,
      group: "Fed",
      question: q,
      yes: "Yes",
      no: "No",
      closesAt: pm.closeTime,
      poly: { eventId: ev.eventId, yes: pm.marketId, no: pm.marketId, noIsBuyNo: true },
      kalshi: { event: "KXFEDDECISION-27JAN", yes: km.ticker, no: km.ticker, noIsNo: true },
    });
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const all = [...(await games()), ...(await nominees()), ...(await fed())];
  const ids = new Set<string>();
  const uniq = all.filter((m) => m.id.length <= 32 && !ids.has(m.id) && ids.add(m.id));
  const file = new URL("../../shared/markets.json", import.meta.url).pathname;
  fs.writeFileSync(file, JSON.stringify({ builtAt: new Date().toISOString(), markets: uniq }, null, 1));
  console.log(`${uniq.length} matched markets →`, file);
  for (const m of uniq) console.log(" ", m.id.padEnd(28), m.question);
}
