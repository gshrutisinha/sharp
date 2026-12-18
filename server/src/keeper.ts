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
