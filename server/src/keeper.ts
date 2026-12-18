// The keeper: opens books, keeps the devnet house maker quoting at the Polymarket mid, copies
// fills into makers' wallets, and settles books from Polymarket's result on Solana.
import { PublicKey, type TransactionInstruction } from "@solana/web3.js";
import { SharpClient, ONE, YES, NO, ADMIN, type Book, polyResultPda } from "../../shared/chain";
import type { Market } from "./catalog";
import { fairYes, getTops } from "./quotes";
import { JUP, getJson, sleep } from "./venues";

export interface Fill {
  market: string;
  side: "yes" | "no";
  price: number;
  shares: number;
  at: number;
}

export class Keeper {
  books = new Map<string, Book>();
  activity: Fill[] = [];
  settled = new Map<string, { outcome: "yes" | "no"; resultKey: string; at: number }>();
  log: (msg: string) => void;
  private lastVolume = new Map<string, number>();
  private lastOrders = new Map<string, Map<number, { owner: string; filled: number; shares: number; side: number; price: number }>>();
  private quotedAt = new Map<string, number>();
  private resolveCheckAt = new Map<string, number>();
  makerOn = (globalThis as any).process?.env?.SHARP_MAKER !== "0";
  /** Worker mode: send housekeeping transactions without waiting; the next pass re-reads the books */
  fast = false;
  private send(ixs: TransactionInstruction[]) {
    return this.fast ? this.c.sendErFast(ixs) : this.c.sendEr(ixs);
  }

  constructor(
    public readonly c: SharpClient,
    public markets: () => Market[],
  ) {
    this.log = (m) => console.log(new Date().toISOString().slice(11, 19), m);
  }

  async readBooks() {
    const ms = this.markets();
    const got = await this.c.fetchBooks(ms.map((m) => m.id));
    ms.forEach((m, i) => {
      const b = got[i];
      if (b) this.books.set(m.id, b);
    });
  }

  /** Open a book for every listed market that does not have one yet. */
  async openBooks() {
    const now = Date.now() / 1000;
    const missing = this.markets().filter((m) => !this.books.has(m.id) && m.closesAt > now + 120);
    for (let i = 0; i < missing.length; i += 3) {
      const batch = missing.slice(i, i + 3);
      try {
        await this.send(batch.map((m) => this.c.openBookIx(m.id, m.closesAt)));
        this.log(`opened ${batch.map((m) => m.id).join(", ")}`);
      } catch (e: any) {
        this.log(`open failed: ${e.message}`);
      }
    }
    if (missing.length) await this.readBooks();
  }

  async ensureMakerWallet() {
    let w = await this.c.fetchWallet();
    if (!w) {
      await this.c.sendEr([this.c.openWalletIx()]);
      w = await this.c.fetchWallet();
    }
    if (w && w.balance < 200_000 * ONE) {
      await this.c.sendEr([this.c.creditIx(1_000_000 * ONE)]);
      this.log("maker topped up with $1,000,000 test money");
    }
  }

  /** Find fills since the last pass: record them and sync the resting side's wallet. */
  async trackFills() {
    const syncs: TransactionInstruction[] = [];
    for (const [id, b] of this.books) {
      const prev = this.lastOrders.get(id);
      const now = new Map(b.orders.map((o) => [o.id, { owner: o.owner, filled: o.filled, shares: o.shares, side: o.side, price: o.price }]));
      if (prev && b.volume > (this.lastVolume.get(id) ?? 0)) {
        const owners = new Set<string>();
        for (const [oid, o] of prev) {
          const n = now.get(oid);
          const filled = (n ? n.filled : o.shares) - o.filled;
          if (filled <= 0) continue;
          owners.add(o.owner);
          // the newcomer took the other side of this resting order, at $1 - its price
          this.activity.unshift({ market: id, side: o.side === YES ? "no" : "yes", price: (ONE - o.price) / ONE, shares: filled, at: Date.now() });
        }
        for (const ow of owners) if (ow !== ADMIN.toBase58()) syncs.push(this.c.syncIx(id, new PublicKey(ow)));
        this.activity = this.activity.slice(0, 40);
      }
      this.lastVolume.set(id, b.volume);
      this.lastOrders.set(id, now);
    }
    for (let i = 0; i < syncs.length; i += 4) {
      await this.send(syncs.slice(i, i + 4)).catch((e) => this.log(`sync failed: ${e.message}`));
    }
  }

  /** Devnet house maker: one YES and one NO order per market, just inside the Polymarket mid. */
  async quote() {
    if (!this.makerOn) return;
    const me = ADMIN.toBase58();
    const now = Date.now() / 1000;
    const ixs: TransactionInstruction[] = [];
    for (const m of this.markets()) {
      const b = this.books.get(m.id);
      if (!b || b.status !== "open" || m.closesAt < now + 90) continue;
      const fair = fairYes(getTops(m.id));
      if (fair === undefined || fair < 0.02 || fair > 0.98) continue;
      const tick = 0.003;
      const want = {
        [YES]: Math.max(1000, Math.round((fair - tick) * 1000) * 1000),
        [NO]: Math.max(1000, Math.round((1 - fair - tick) * 1000) * 1000),
      } as Record<number, number>;
      for (const side of [YES, NO]) {
        const mine = b.orders.filter((o) => o.owner === me && o.side === side);
        const price = want[side];
        const shares = Math.min(20_000, Math.max(10, Math.floor((side === YES ? 150 : 150) / (price / ONE))));
        const good = mine.length === 1 && Math.abs(mine[0].price - price) < 2000 && mine[0].shares - mine[0].filled > mine[0].shares * 0.3;
        if (good) continue;
        const last = this.quotedAt.get(`${m.id}:${side}`) ?? 0;
        if (Date.now() - last < 20_000) continue;
        this.quotedAt.set(`${m.id}:${side}`, Date.now());
        for (const o of mine) ixs.push(this.c.cancelIx(m.id, o.id));
        ixs.push(this.c.placeIx(m.id, side, price, shares, true));
      }
    }
    for (let i = 0; i < ixs.length; i += 4) {
      await this.send(ixs.slice(i, i + 4)).catch((e) => this.log(`quote failed: ${e.message}`));
    }
    if (ixs.length) this.log(`requoted ${ixs.length} orders`);
  }

  /** Settle books whose Polymarket market has resolved, then pay everyone in them. */
  async settle() {
    const now = Date.now() / 1000;
    for (const m of this.markets()) {
      const b = this.books.get(m.id);
      if (!b) continue;
      if (b.status === "settled") {
        if (b.positions.some((p) => !p.paid) || b.orders.length) await this.payAll(m.id, b);
        continue;
      }
      if (m.closesAt > now) continue;
      const due = this.resolveCheckAt.get(m.id) ?? 0;
      if (Date.now() < due) continue;
      this.resolveCheckAt.set(m.id, Date.now() + 120_000);
      try {
        const pm = await getJson(`${JUP}/markets/${m.poly.yes}`);
        await sleep(2100);
        if (pm.status !== "closed" || !pm.result || !pm.marketResultPubkey) continue;
        const outcome = pm.result === "yes" ? YES : NO;
        const rk = new PublicKey(pm.marketResultPubkey);
        // the result account on mainnet must really be Jupiter's (owner + layout checked)
        const info = await fetch("https://api.mainnet-beta.solana.com", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getAccountInfo", params: [rk.toBase58(), { encoding: "base64" }] }),
        }).then((r) => r.json());
        const v = info?.result?.value;
        if (!v || v.owner !== "3ZZuTbwC6aJbvteyVxXUS7gtFYdf7AuXeitx6VyvjvUp") continue;
        const data = Buffer.from(v.data[0], "base64");
        const onchain = data[44] === 1 ? YES : NO;
        if (onchain !== outcome) {
          this.log(`${m.id}: API says ${pm.result} but the chain says otherwise, waiting`);
          continue;
        }
        const id32 = data.subarray(12, 44).toString("utf8");
        if (!polyResultPda(id32).equals(rk)) continue;
        await this.c.sendEr([this.c.bindResultIx(m.id, rk), this.c.settleMirrorIx(m.id, outcome)]);
        this.settled.set(m.id, { outcome: outcome === YES ? "yes" : "no", resultKey: rk.toBase58(), at: Date.now() });
        this.log(`settled ${m.id}: ${outcome === YES ? m.yes : m.no} (result ${rk.toBase58()})`);
      } catch (e: any) {
        this.log(`resolve check ${m.id}: ${e.message}`);
      }
    }
  }

  private async payAll(id: string, b: Book) {
    const owners = new Set([...b.positions.filter((p) => !p.paid).map((p) => p.owner), ...b.orders.map((o) => o.owner)]);
    const ixs = [...owners].map((o) => this.c.payoutIx(id, new PublicKey(o)));
    for (let i = 0; i < ixs.length; i += 4) await this.send(ixs.slice(i, i + 4)).catch((e) => this.log(`payout failed: ${e.message}`));
    if (ixs.length) this.log(`paid ${ixs.length} wallets in ${id}`);
  }

  /** One keeper pass. Pass n counts up; slower jobs run every few passes. */
  async tick(n: number) {
    try {
      if (n === 0 || n % 200 === 0) await this.ensureMakerWallet();
      await this.readBooks();
      await this.trackFills();
      if (n % 12 === 0) await this.openBooks();
      if (n % 3 === 0) await this.quote();
      if (n % 6 === 0) await this.settle();
    } catch (e: any) {
      this.log(`keeper: ${e.message}`);
    }
  }

  async loop() {
    for (let n = 0; ; n++) {
      await this.tick(n);
      await sleep(1500);
    }
  }
}
