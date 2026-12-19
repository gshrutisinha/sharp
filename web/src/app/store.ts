// App state: the user's SHARP account, their private wallet (read from the TEE), live markets.
import { useSyncExternalStore } from "react";
import { Keypair } from "@solana/web3.js";
import bs58 from "bs58";
import { SharpClient, bookPda, type Wallet } from "@shared/chain";

export type Side = "yes" | "no";
export type Venue = "sharp" | "polymarket" | "kalshi";
export interface SideView {
  sharp?: number;
  polymarket?: number;
  kalshi?: number;
  allIn: { sharp?: number; polymarket?: number; kalshi?: number };
  best: Venue | null;
}
export interface MarketView {
  id: string;
  group: string;
  question: string;
  yes: string;
  no: string;
  closesAt: number;
  image?: string;
  poly: { eventId: string; yes: string; no: string };
  kalshi: { event: string; yes: string; no: string };
  yesSide: SideView;
  noSide: SideView;
  book: { status: "open" | "settled"; outcome: Side | null; volume: number; resultKey: string | null; mirrored: boolean } | null;
  settledAt?: number | null;
  spark?: (number | null)[];
}
export interface RouteQuote {
  venue: Venue;
  shares: number;
  avgPrice: number;
  fee: number;
  total: number;
  perShare: number;
  executable: boolean;
  note: string;
}
export interface Activity {
  market: string;
  side: Side;
  price: number;
  shares: number;
  at: number;
  question?: string;
  label?: string;
}
/** where the SHARP key came from */
export type Account = { key: string; source: "browser" } | { key: string; source: "wallet"; wallet: string; walletName: string };

interface State {
  account: Account | null;
  ready: boolean;
  hasWallet: boolean | null;
  wallet: Wallet | null;
  markets: MarketView[];
  marketsAt: number;
  marketsError: string | null;
  activity: Activity[];
  toast: { text: string; kind: "ok" | "err" } | null;
}

let state: State = { account: null, ready: false, hasWallet: null, wallet: null, markets: [], marketsAt: 0, marketsError: null, activity: [], toast: null };
const subs = new Set<() => void>();
const set = (p: Partial<State>) => {
  state = { ...state, ...p };
  subs.forEach((f) => f());
};
export const getState = () => state;
export const useStore = <T,>(pick: (s: State) => T) =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => pick(state),
  );

// ── account ──
// The SHARP key signs every bet, so betting never needs a wallet popup. It is either made in this
// browser, or derived from one signature by the user's own wallet (same wallet → same account anywhere).
// ?account=b gives a second, separate account in another tab (to bet against yourself).
export const accountName = (new URLSearchParams(location.search).get("account") ?? "").replace(/[^a-z0-9]/gi, "").slice(0, 12);
const SLOT = accountName ? `sharp-key-${accountName}` : "sharp-key";
const META = `${SLOT}-meta`;
const storage = {
  get: (k: string) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k: string, v: string) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* private mode: this session only */
    }
  },
  del: (k: string) => {
    try {
      localStorage.removeItem(k);
    } catch {
      /* ignore */
    }
  },
};

// live bindings: modules that import these always see the current account
export let keypair: Keypair = Keypair.generate();
export let client = new SharpClient(keypair, storage);
export let me = keypair.publicKey.toBase58();
let unsub: (() => void) | null = null;

function activate(kp: Keypair, meta: Account) {
  keypair = kp;
  client = new SharpClient(kp, storage);
  me = kp.publicKey.toBase58();
  unsub?.();
  unsub = null;
  set({ account: meta, wallet: null, hasWallet: null, ready: false });
}

/** restore the saved account, if this browser has one */
export function restoreAccount() {
  const k = storage.get(SLOT);
  if (!k) return set({ ready: true, account: null });
  try {
    const kp = Keypair.fromSecretKey(bs58.decode(k));
    const meta = JSON.parse(storage.get(META) ?? "null") ?? { source: "browser" };
    activate(kp, { ...meta, key: kp.publicKey.toBase58() });
  } catch {
    set({ ready: true, account: null });
  }
}

function save(kp: Keypair, meta: Account) {
  storage.set(SLOT, bs58.encode(kp.secretKey));
  storage.set(META, JSON.stringify(meta));
  activate(kp, meta);
}

export function startWithBrowserKey() {
  const kp = Keypair.generate();
  save(kp, { source: "browser", key: kp.publicKey.toBase58() });
}

export function startWithWalletKey(kp: Keypair, wallet: string, walletName: string) {
  save(kp, { source: "wallet", key: kp.publicKey.toBase58(), wallet, walletName });
}

export function signOut() {
  storage.del(SLOT);
  storage.del(META);
  unsub?.();
  unsub = null;
  set({ account: null, wallet: null, hasWallet: null, ready: true });
}

export async function loadWallet() {
  if (!state.account) return;
  try {
    const w = await client.fetchWallet();
    set({ wallet: w, hasWallet: !!w, ready: true });
    if (w && !unsub) unsub = await client.onWallet((nw) => set({ wallet: nw }));
  } catch (e: any) {
    set({ ready: true, hasWallet: null });
    toast(`Can't reach MagicBlock's rollup: ${e.message}`, "err");
  }
}

export async function openWallet() {
  const r = await client.sendEr([client.openWalletIx()]);
  await loadWallet();
  return r;
}

export async function refill() {
  await client.sendEr([client.refillIx()]);
  await loadWallet();
}

// ── markets + activity, polled from the router ──
export async function loadMarkets() {
  try {
    const r = await fetch("/api/markets");
    if (!r.ok) throw new Error(`router ${r.status}`);
    const d = await r.json();
    set({ markets: d.markets, marketsAt: d.updatedAt, marketsError: null });
  } catch (e: any) {
    set({ marketsError: e.message });
  }
  try {
    const a = await fetch("/api/activity").then((r) => r.json());
    set({ activity: a });
  } catch {
    /* optional */
  }
}

/** [t, yesSharp, yesPoly, yesKalshi, noSharp, noPoly, noKalshi] */
export type HistoryPoint = [number, number | null, number | null, number | null, number | null, number | null, number | null];
export async function fetchHistory(market: string): Promise<HistoryPoint[]> {
  const r = await fetch(`/api/history?market=${encodeURIComponent(market)}`);
  if (!r.ok) return [];
  return (await r.json()).points;
}

export async function quote(market: string, side: Side, stake: number): Promise<{ routes: RouteQuote[]; best: string | null }> {
  const r = await fetch(`/api/quote?market=${encodeURIComponent(market)}&side=${side}&stake=${stake}&user=${me}`);
  const d = await r.json();
  if (!r.ok) throw new Error(d.error ?? `quote failed (${r.status})`);
  return d;
}

export type Routed = { venue: "polymarket" | "kalshi"; market: string; orderId: number; shares: number; perShare: number; fee: number; venueMarket: string; at: number; ms?: number; mainnet?: string };
/** Devnet stand-in for venue execution: the router's desk fills our resting order at the venue's live price. */
export async function routeToVenue(market: string, side: Side, venue: "polymarket" | "kalshi", orderId: number): Promise<Routed> {
  const r = await fetch("/api/route", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ market, side, venue, orderId, user: me }) });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error ?? `route failed (${r.status})`);
  return d;
}
export async function fetchRouted(): Promise<Routed[]> {
  const r = await fetch(`/api/routed?user=${me}`);
  return r.ok ? r.json() : [];
}

/** book PDA → market id, for listing bets */
const bookIndex = new Map<string, string>();
export function marketForBook(book: string, markets: MarketView[]) {
  if (!bookIndex.size || bookIndex.size < markets.length) for (const m of markets) bookIndex.set(bookPda(m.id).toBase58(), m.id);
  const id = bookIndex.get(book);
  return markets.find((m) => m.id === id);
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function toast(text: string, kind: "ok" | "err" = "ok") {
  set({ toast: text ? { text, kind } : null });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => set({ toast: null }), 5000);
}

export const usd = (micro: number) => `$${(micro / 1e6).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** share prices in dollars: $0.628 */
export const cents = (p: number | undefined | null) => (p === undefined || p === null ? "—" : `$${p.toFixed(3)}`);
/** the chance a YES price implies */
export const pct = (p: number | undefined | null) => (p === undefined || p === null ? "—" : `${Math.round(p * 100)}%`);
export const VENUE = { sharp: "SHARP", polymarket: "Polymarket", kalshi: "Kalshi" } as const;
export const short = (k: string) => `${k.slice(0, 4)}…${k.slice(-4)}`;
export const GROUP_LABEL: Record<string, string> = { "2028": "Politics", Fed: "Economy", NBA: "NBA", NFL: "NFL", NHL: "NHL" };
/** short side label: a team's nickname ("Ravens"), otherwise the label as is */
export const sideName = (m: { group: string }, label: string) => (["NBA", "NFL", "NHL"].includes(m.group) ? label.split(" ").pop()! : label);
