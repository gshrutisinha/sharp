// SHARP on Cloudflare. A single Durable Object holds the router state; an alarm every ~2 s runs either
// one keeper pass or one venue request of the price refresh, so each run stays small.
import { DurableObject } from "cloudflare:workers";
import { Keypair } from "@solana/web3.js";
import { SharpClient } from "../../shared/chain";
import catalog from "../../shared/markets.json";
import type { Market } from "../../server/src/catalog";
import { SharpRouter, type Store, type Pt } from "../../server/src/router";
import { planRefresh, runJob, finishRefresh, exportTops, importTops, lastRefresh, type Job, type Acc } from "../../server/src/quotes";

interface Env {
  ROUTER: DurableObjectNamespace<RouterDO>;
  ADMIN_KEY: string; // JSON array secret key of the devnet keeper (wrangler secret)
  ALLOW_ORIGIN?: string;
}

const TICK_MS = 2000;
const REFRESH_EVERY_MS = 45_000;
const CHUNKS = 8;

const cors = (env: Env) => ({
  "access-control-allow-origin": env.ALLOW_ORIGIN ?? "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type",
});

export class RouterDO extends DurableObject<Env> {
  router!: SharpRouter;
  private jobs: Job[] = [];
  private acc: Acc | null = null;
  private n = 0;
  private keeperPass = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      const s = ctx.storage;
      const store: Store = {
        get: (k) => s.get(k),
        put: (k, v) => s.put(k, v),
        async getHistory() {
          const parts = await s.get<Record<string, Pt[]>>(Array.from({ length: CHUNKS }, (_, i) => `h${i}`));
          return Object.assign({}, ...parts.values());
        },
        async putHistory(h) {
          const parts: Record<string, Pt[]>[] = Array.from({ length: CHUNKS }, () => ({}));
          Object.keys(h).forEach((id, i) => (parts[i % CHUNKS][id] = h[id]));
          await s.put(Object.fromEntries(parts.map((p, i) => [`h${i}`, p])));
        },
      };
      const tokens = new Map<string, string>();
      const client = new SharpClient(Keypair.fromSecretKey(Uint8Array.from(JSON.parse(env.ADMIN_KEY))), { get: (k) => tokens.get(k) ?? null, set: (k, v) => void tokens.set(k, v) });
      client.pollMs = 250;
      this.router = new SharpRouter(client, (catalog as { markets: Market[] }).markets, store);
      this.router.maxHistory = 1500;
      this.router.keeper.fast = true;
      await this.router.init();
      importTops(await s.get("tops"));
      if (!(await s.getAlarm())) await s.setAlarm(Date.now() + 500);
    });
  }

  async alarm() {
    try {
      // alternate: keeper pass, price job, keeper pass, price job ...
      if (this.n++ % 2 === 0) {
        if (lastRefresh) await this.router.keeper.tick(this.keeperPass++);
      } else {
        await this.priceJob();
      }
    } catch (e: any) {
      this.router.keeper.log(`alarm: ${e.message}`);
    } finally {
      await this.ctx.storage.setAlarm(Date.now() + TICK_MS);
    }
  }

  private backfilled: Set<string> | null = null;
  private slot = 0;

  /** spare slot: load one market's last 7 days of venue prices into the chart history */
  private async backfillOne() {
    this.backfilled ??= new Set((await this.ctx.storage.get<string[]>("backfilled")) ?? []);
    // open markets first, soonest-closing first: those are the ones people look at
    const now = Date.now() / 1000;
    const m = this.router.markets.filter((x) => !this.backfilled!.has(x.id)).sort((a, b) => Number(b.closesAt > now) - Number(a.closesAt > now) || a.closesAt - b.closesAt)[0];
    if (!m) return;
    const n = await this.router.backfill(m).catch(() => 0);
    this.backfilled.add(m.id);
    await this.ctx.storage.put("backfilled", [...this.backfilled]);
    if (n) await this.router.store.putHistory(this.router.history);
  }

  private async priceJob() {
    if (!this.acc) {
      if (Date.now() - lastRefresh < REFRESH_EVERY_MS) return lastRefresh ? this.backfillOne() : undefined;
      const plan = planRefresh(this.router.markets);
      this.jobs = plan.jobs;
      this.acc = plan.acc;
    }
    if (++this.slot % 3 === 0) return this.backfillOne();
    const job = this.jobs.shift();
    if (job) {
      try {
        this.jobs.push(...(await runJob(job, this.acc, this.router.markets, this.jobs)));
      } catch (e: any) {
        this.router.keeper.log(`price job: ${e.message}`);
      }
    }
    if (!this.jobs.length) {
      finishRefresh(this.router.markets, this.acc);
      this.acc = null;
      await this.ctx.storage.put("tops", exportTops());
      await this.router.recordHistory();
    }
  }

  async fetch(req: Request): Promise<Response> {
    if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + 500);
    const r = await this.router.handle(req.method, new URL(req.url), () => req.json());
    return Response.json(r.body, { status: r.status, headers: { ...cors(this.env), "cache-control": "no-store" } });
  }
}

const stub = (env: Env) => env.ROUTER.get(env.ROUTER.idFromName("main"));

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { headers: cors(env) });
    if (url.pathname.startsWith("/api/")) return stub(env).fetch(req);
    return new Response("SHARP router. See /api/health", { headers: cors(env) });
  },
  async scheduled(_e: ScheduledController, env: Env) {
    await stub(env).fetch("https://sharp/api/health");
  },
} satisfies ExportedHandler<Env>;
