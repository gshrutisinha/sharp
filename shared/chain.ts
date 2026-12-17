// SHARP chain client: Solana + MagicBlock's Private Ephemeral Rollup (TEE) for one keypair.
// Shared by the web app, the keeper and the scripts.
import * as anchorNs from "@coral-xyz/anchor";
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import nacl from "tweetnacl";
import type { Buffer as NodeBuffer } from "buffer";
const Buffer: typeof NodeBuffer = (globalThis as any).Buffer;
import bs58 from "bs58";
import {
  EPHEMERAL_VAULT_ID,
  MAGIC_PROGRAM_ID,
  PERMISSION_PROGRAM_ID,
  delegateBufferPdaFromDelegatedAccountAndOwnerProgram,
  delegationMetadataPdaFromDelegatedAccount,
  delegationRecordPdaFromDelegatedAccount,
  getAuthToken,
  permissionPdaFromAccount,
} from "@magicblock-labs/ephemeral-rollups-sdk";
import idl from "./idl/sharp.json";

const ns: any = anchorNs;
const BN = ns.BN ?? ns["default"]?.BN;
const BorshCoder = ns.BorshCoder ?? ns["default"]?.BorshCoder;

export const PROGRAM_ID = new PublicKey((idl as any).address);
export const BASE_ENDPOINT = "https://rpc.magicblock.app/devnet";
export const TEE_ENDPOINT = "https://devnet-tee.magicblock.app";
export const TEE_WS = "wss://devnet-tee.magicblock.app";
export const TEE_VALIDATOR = new PublicKey("MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo");
export const DELEGATION_PROGRAM_ID = new PublicKey("DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh");
export const ADMIN = new PublicKey("AM65reBPck1YaJPhjeEFHUhhbqn3HJzksAEfGHBcn6MR");
export const POLY_RESULT_PROGRAM = new PublicKey("3ZZuTbwC6aJbvteyVxXUS7gtFYdf7AuXeitx6VyvjvUp");

export const ONE = 1_000_000;
export const YES = 1;
export const NO = 2;
export const BET_STATUS = ["", "open", "filled", "won", "lost", "cancelled", "refunded"] as const;
export type BetStatus = (typeof BET_STATUS)[number];

const coder = new BorshCoder(idl as any);

const pda = (seeds: Uint8Array[]) => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];
export const marketBytes = (id: string) => {
  const b = Buffer.alloc(32);
  Buffer.from(id, "utf8").copy(b);
  return b;
};
export const hubPda = () => pda([Buffer.from("hub")]);
export const bookPda = (market: string) => pda([Buffer.from("book"), marketBytes(market)]);
export const walletPda = (owner: PublicKey) => pda([Buffer.from("wallet"), owner.toBuffer()]);
/** Jupiter's Polymarket result account: PDA ["market_result", <32-char id>] of 3ZZu… */
export const polyResultPda = (id32: string) => PublicKey.findProgramAddressSync([Buffer.from("market_result"), Buffer.from(id32)], POLY_RESULT_PROGRAM)[0];

const ix = (name: string, args: Record<string, unknown>, keys: { pubkey: PublicKey; isSigner: boolean; isWritable: boolean }[]) =>
  new TransactionInstruction({ programId: PROGRAM_ID, keys, data: coder.instruction.encode(name, args) });
const w = (pubkey: PublicKey, isSigner = false) => ({ pubkey, isSigner, isWritable: true });
const r = (pubkey: PublicKey, isSigner = false) => ({ pubkey, isSigner, isWritable: false });

// ── decoders (offsets checked by the program's layout test) ──
export interface Order { owner: string; id: number; price: number; shares: number; filled: number; side: number; active: boolean }
export interface Position { owner: string; yes: number; no: number; paid: boolean }
export interface Book {
  market: string;
  resultKey: string | null;
  closeTs: number;
  volume: number;
  escrow: number;
  status: "open" | "settled";
  outcome: 0 | 1 | 2;
  mirrored: boolean;
  orders: Order[];
  positions: Position[];
}
export interface Bet {
  slot: number;
  book: string;
  orderId: number;
  price: number;
  shares: number;
  filled: number;
  cost: number;
  payout: number;
  ts: number;
  side: number;
  status: BetStatus;
}
export interface Wallet { owner: string; balance: number; locked: number; deposited: number; refills: number; bets: Bet[] }

const ZERO32 = "11111111111111111111111111111111";
const key = (d: Uint8Array, o: number) => new PublicKey(d.subarray(o, o + 32)).toBase58();
const str32 = (d: Uint8Array, o: number) => Buffer.from(d.subarray(o, o + 32)).toString("utf8").replace(/\0+$/, "");

export function decodeBook(d: Uint8Array): Book {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const u64 = (o: number) => Number(v.getBigUint64(o, true));
  const orders: Order[] = [];
  for (let i = 0; i < 40; i++) {
    const o = 104 + i * 56;
    if (d[o + 49] !== 1) continue;
    orders.push({ owner: key(d, o), id: v.getUint32(o + 32, true), price: v.getUint32(o + 36, true), shares: v.getUint32(o + 40, true), filled: v.getUint32(o + 44, true), side: d[o + 48], active: true });
  }
  const positions: Position[] = [];
  for (let i = 0; i < 48; i++) {
    const o = 2344 + i * 56;
    const owner = key(d, o);
    if (owner === ZERO32) continue;
    positions.push({ owner, yes: u64(o + 32), no: u64(o + 40), paid: u64(o + 48) === 1 });
  }
  const rk = key(d, 40);
  return {
    market: str32(d, 8),
    resultKey: rk === ZERO32 ? null : rk,
    closeTs: Number(v.getBigInt64(72, true)),
    volume: u64(80),
    escrow: u64(88),
    status: d[100] === 2 ? "settled" : "open",
    outcome: d[101] as 0 | 1 | 2,
    mirrored: d[102] === 1,
    orders,
    positions,
  };
}

export function decodeWallet(d: Uint8Array): Wallet {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const u64 = (o: number) => Number(v.getBigUint64(o, true));
  const bets: Bet[] = [];
  for (let i = 0; i < 32; i++) {
    const o = 72 + i * 80;
    const status = d[o + 73];
    if (!status) continue;
    bets.push({
      slot: i,
      book: key(d, o),
      orderId: v.getUint32(o + 32, true),
      price: v.getUint32(o + 36, true),
      shares: v.getUint32(o + 40, true),
      filled: v.getUint32(o + 44, true),
      cost: u64(o + 48),
      payout: u64(o + 56),
      ts: Number(v.getBigInt64(o + 64, true)),
      side: d[o + 72],
      status: BET_STATUS[status] ?? "",
    });
  }
  bets.sort((a, b) => b.ts - a.ts);
  return { owner: key(d, 8), balance: u64(40), locked: u64(48), deposited: u64(56), refills: v.getUint32(64, true), bets };
}

export interface TokenStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

export class SharpClient {
  readonly base: Connection;
  private tee: Connection | null = null;
  private teeExpiry = 0;
  private blockhash: { hash: string; at: number } | null = null;

  constructor(
    public readonly keypair: Keypair,
    private store?: TokenStore,
  ) {
    this.base = new Connection(BASE_ENDPOINT, "confirmed");
  }
  get publicKey() {
    return this.keypair.publicKey;
  }

  /** A TEE connection authenticated as this keypair: the only way to read its private accounts. */
  async teeConn(): Promise<Connection> {
    if (this.tee && Date.now() < this.teeExpiry - 60_000) return this.tee;
    const cacheKey = `sharp-tee-${this.publicKey.toBase58()}`;
    let auth: { token: string; expiresAt: number } | null = null;
    try {
      const c = this.store?.get(cacheKey);
      if (c) auth = JSON.parse(c);
    } catch {
      auth = null;
    }
    const exp = (a: { expiresAt: number }) => (a.expiresAt > 1e12 ? a.expiresAt : a.expiresAt * 1000);
    if (!auth || exp(auth) - Date.now() < 120_000) {
      auth = await getAuthToken(TEE_ENDPOINT, this.publicKey, (m: Uint8Array) => Promise.resolve(nacl.sign.detached(m, this.keypair.secretKey)));
      try {
        this.store?.set(cacheKey, JSON.stringify(auth));
      } catch {
        /* storage unavailable */
      }
    }
    this.tee = new Connection(`${TEE_ENDPOINT}?token=${auth.token}`, { wsEndpoint: `${TEE_WS}?token=${auth.token}`, commitment: "confirmed" });
    this.teeExpiry = exp(auth);
    return this.tee;
  }

  async sendBase(ixs: TransactionInstruction[]): Promise<string> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const { blockhash, lastValidBlockHeight } = await this.base.getLatestBlockhash("confirmed");
      const tx = new Transaction().add(...ixs);
      tx.feePayer = this.publicKey;
      tx.recentBlockhash = blockhash;
      tx.sign(this.keypair);
      const raw = tx.serialize();
      const sig = await this.base.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 });
      while ((await this.base.getBlockHeight("confirmed")) <= lastValidBlockHeight) {
        const st = (await this.base.getSignatureStatus(sig)).value;
        if (st?.err) throw new Error(`base tx failed ${JSON.stringify(st.err)} (${sig})`);
        if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) return sig;
        await this.base.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => {});
        await new Promise((res) => setTimeout(res, 1500));
      }
    }
    throw new Error("base tx expired 3 times");
  }

  private async freshBlockhash(conn: Connection) {
    if (!this.blockhash || Date.now() - this.blockhash.at > 10_000) {
      const r = await conn.getLatestBlockhash();
      this.blockhash = { hash: r.blockhash, at: Date.now() };
    }
    return this.blockhash.hash;
  }

  /** how often sendEr checks for confirmation; the Worker raises this to save outgoing requests */
  pollMs = 30;

  /** Sign and send without waiting for confirmation (keeper housekeeping: the next pass re-reads state). */
  async sendErFast(ixs: TransactionInstruction[]): Promise<string> {
    const conn = await this.teeConn();
    const tx = new Transaction().add(...ixs);
    tx.feePayer = this.publicKey;
    tx.recentBlockhash = await this.freshBlockhash(conn);
    tx.sign(this.keypair);
    await conn.sendRawTransaction(tx.serialize(), { skipPreflight: true });
    return bs58.encode(tx.signature!);
  }

  /** Send to the rollup and wait (ms) for it to land. Throws with the program's error. */
  async sendEr(ixs: TransactionInstruction[]): Promise<{ sig: string; ms: number }> {
    const conn = await this.teeConn();
    const t0 = performance.now();
    const tx = new Transaction().add(...ixs);
    tx.feePayer = this.publicKey;
    tx.recentBlockhash = await this.freshBlockhash(conn);
    tx.sign(this.keypair);
    const raw = tx.serialize();
    const sig = bs58.encode(tx.signature!);
    try {
      await conn.sendRawTransaction(raw, { skipPreflight: true });
    } catch (e: any) {
      const m = String(e?.message ?? e);
      if (/blockhash not found/i.test(m)) {
        this.blockhash = null;
        return this.sendEr(ixs);
      }
      if (!/already been processed/i.test(m)) throw e;
    }
    const deadline = Date.now() + 20_000;
    let resendAt = Date.now() + 1500;
    while (Date.now() < deadline) {
      if (Date.now() > resendAt) {
        resendAt = Date.now() + 1500;
        void conn.sendRawTransaction(raw, { skipPreflight: true }).catch(() => {});
      }
      const st = (await conn.getSignatureStatus(sig)).value;
      if (st) {
        if (st.err) {
          const t = await conn.getTransaction(sig, { maxSupportedTransactionVersion: 0 }).catch(() => null);
          const logs = t?.meta?.logMessages ?? [];
          const code = (st.err as any)?.InstructionError?.[1]?.Custom;
          const known = (idl as any).errors?.find((e: any) => e.code === code)?.msg;
          const msg = known ?? logs.map((l) => /Error Message: (.*)$/.exec(l)?.[1]).find(Boolean);
          throw new Error(msg ? msg.replace(/\.$/, "") : `transaction failed ${JSON.stringify(st.err)} (${sig})`);
        }
        return { sig, ms: Math.round(performance.now() - t0) };
      }
      await new Promise((res) => setTimeout(res, this.pollMs));
    }
    throw new Error(`not confirmed: ${sig}`);
  }

  // ── reads ──
  async fetchWallet(owner = this.publicKey): Promise<Wallet | null> {
    const conn = await this.teeConn();
    const info = await conn.getAccountInfo(walletPda(owner));
    return info && info.data.length >= 2632 ? decodeWallet(info.data) : null;
  }
  /** Readable only by the keeper. */
  async fetchBooks(markets: string[]): Promise<(Book | null)[]> {
    const conn = await this.teeConn();
    const out: (Book | null)[] = [];
    for (let i = 0; i < markets.length; i += 50) {
      const infos = await conn.getMultipleAccountsInfo(markets.slice(i, i + 50).map(bookPda));
      out.push(...infos.map((x) => (x && x.data.length >= 5032 ? decodeBook(x.data) : null)));
    }
    return out;
  }
  async onWallet(cb: (w: Wallet) => void): Promise<() => void> {
    const conn = await this.teeConn();
    const id = conn.onAccountChange(walletPda(this.publicKey), (acc) => acc.data.length >= 2632 && cb(decodeWallet(acc.data)), { commitment: "processed" });
    return () => void conn.removeAccountChangeListener(id).catch(() => {});
  }

  // ── instructions ──
  initHubIx(prefund: number) {
    return ix("init_hub", { prefund: new BN(prefund) }, [w(hubPda()), w(this.publicKey, true), r(SystemProgram.programId)]);
  }
  delegateHubIx() {
    const hub = hubPda();
    return ix("delegate_hub", {}, [
      w(delegateBufferPdaFromDelegatedAccountAndOwnerProgram(hub, PROGRAM_ID)),
      w(delegationRecordPdaFromDelegatedAccount(hub)),
      w(delegationMetadataPdaFromDelegatedAccount(hub)),
      w(hub),
      r(this.publicKey, true),
      r(TEE_VALIDATOR),
      r(PROGRAM_ID),
      r(DELEGATION_PROGRAM_ID),
      r(SystemProgram.programId),
    ]);
  }
  private sealedKeys(target: PublicKey) {
    return [w(hubPda()), w(target), w(permissionPdaFromAccount(target)), w(this.publicKey, true), r(PERMISSION_PROGRAM_ID), w(EPHEMERAL_VAULT_ID), r(MAGIC_PROGRAM_ID)];
  }
  openBookIx(market: string, closeTs: number) {
    return ix("open_book", { market, close_ts: new BN(closeTs) }, this.sealedKeys(bookPda(market)));
  }
  openWalletIx() {
    return ix("open_wallet", {}, this.sealedKeys(walletPda(this.publicKey)));
  }
  refillIx() {
    return ix("refill", {}, [w(walletPda(this.publicKey)), r(this.publicKey, true)]);
  }
  placeIx(market: string, side: number, price: number, shares: number, rest: boolean) {
    return ix("place", { side, price, shares, rest }, [w(hubPda()), w(bookPda(market)), w(walletPda(this.publicKey)), r(this.publicKey, true)]);
  }
  cancelIx(market: string, orderId: number) {
    return ix("cancel", { order_id: orderId }, [w(hubPda()), w(bookPda(market)), w(walletPda(this.publicKey)), r(this.publicKey, true)]);
  }
  syncIx(market: string, owner: PublicKey) {
    return ix("sync", {}, [w(bookPda(market)), w(walletPda(owner)), r(this.publicKey, true)]);
  }
  payoutIx(market: string, owner: PublicKey) {
    return ix("payout", {}, [w(bookPda(market)), w(walletPda(owner)), r(this.publicKey, true)]);
  }
  bindResultIx(market: string, resultKey: PublicKey) {
    return ix("bind_result", { result_key: resultKey }, [w(bookPda(market)), r(this.publicKey, true)]);
  }
  settleIx(market: string, result: PublicKey) {
    return ix("settle", {}, [w(bookPda(market)), r(result)]);
  }
  creditIx(amount: number) {
    return ix("credit", { amount: new BN(amount) }, [w(walletPda(this.publicKey)), r(this.publicKey, true)]);
  }
  settleMirrorIx(market: string, outcome: number) {
    return ix("settle_mirror", { outcome }, [w(bookPda(market)), r(this.publicKey, true)]);
  }
}
