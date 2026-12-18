// SHARP router + keeper on Node, for local development. The deployed copy runs in worker/.
//   npx tsx server/src/main.ts        (PORT=8787)
import http from "http";
import fs from "fs";
import { SharpClient } from "../../shared/chain";
import type { Market } from "./catalog";
import { SharpRouter, type Store, type Pt } from "./router";
import { refreshTops, lastRefresh } from "./quotes";
import { sleep } from "./venues";
import { loadKey, ADMIN_KEY } from "../../scripts/common";

const PORT = Number(process.env.PORT ?? 8787);
const dir = new URL("../../shared/", import.meta.url).pathname;
const catalogFile = `${dir}markets.json`;
const readJson = (f: string) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : undefined);

// small JSON files next to the catalog (all gitignored)
const store: Store = {
  get: async (k) => readJson(`${dir}${k}.json`),
  put: async (k, v) => fs.writeFileSync(`${dir}${k}.json`, JSON.stringify(v)),
  getHistory: async () => readJson(`${dir}history.json`) ?? {},
  putHistory: async (h: Record<string, Pt[]>) => fs.writeFileSync(`${dir}history.json`, JSON.stringify(h)),
};

const markets: Market[] = readJson(catalogFile).markets;
const router = new SharpRouter(new SharpClient(loadKey(ADMIN_KEY)), markets, store);
const log = router.keeper.log;

async function body(req: http.IncomingMessage) {
  let raw = "";
  for await (const c of req) {
    raw += c;
    if (raw.length > 4096) throw new Error("body too large");
  }
  return JSON.parse(raw || "{}");
}

await router.init();
http
  .createServer(async (req, res) => {
    const r = await router.handle(req.method ?? "GET", new URL(req.url ?? "/", "http://x"), () => body(req));
    res.writeHead(r.status, { "content-type": "application/json", "access-control-allow-origin": "*", "cache-control": "no-store" });
    res.end(JSON.stringify(r.body));
  })
  .listen(PORT, "127.0.0.1", () => log(`SHARP router on :${PORT}, ${markets.length} markets`));

// prices: a full refresh, then wait ~45 s
(async () => {
  for (;;) {
    try {
      await refreshTops(router.markets);
      await router.recordHistory();
    } catch (e: any) {
      log(`prices: ${e.message}`);
    }
    await sleep(45_000);
  }
})();
// catalog: re-read when rebuilt
fs.watchFile(catalogFile, { interval: 5000 }, () => {
  try {
    router.markets = readJson(catalogFile).markets;
    log(`catalog reloaded: ${router.markets.length} markets`);
  } catch {
    /* half-written */
  }
});
// keeper starts once the first prices are in
(async () => {
  while (!lastRefresh) await sleep(500);
  router.keeper.loop();
})();
