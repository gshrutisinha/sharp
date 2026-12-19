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
