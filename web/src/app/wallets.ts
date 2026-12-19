// Connect a Solana wallet and derive the SHARP key from one signature.
// ed25519 signatures are deterministic, so the same wallet always derives the same SHARP account.
// The signature never leaves the browser and the message cannot move funds.
import { Keypair } from "@solana/web3.js";

export interface WalletProvider {
  id: string;
  name: string;
  icon: string; // short monogram for our own tile, no third-party artwork
  get: () => any | undefined;
  url: string;
}

const w = () => window as any;
export const WALLETS: WalletProvider[] = [
  { id: "phantom", name: "Phantom", icon: "P", get: () => w().phantom?.solana ?? (w().solana?.isPhantom ? w().solana : undefined), url: "https://phantom.com/download" },
  { id: "solflare", name: "Solflare", icon: "S", get: () => w().solflare, url: "https://solflare.com/download" },
  { id: "backpack", name: "Backpack", icon: "B", get: () => w().backpack, url: "https://backpack.app/downloads" },
];

export const MESSAGE = [
  "SHARP private account",
  "",
  "Signing creates your SHARP betting key. It does not move funds or approve any transaction.",
  "The same wallet always opens the same SHARP account.",
].join("\n");

export async function connectAndDerive(p: WalletProvider): Promise<{ kp: Keypair; wallet: string }> {
  const prov = p.get();
  if (!prov) throw new Error(`${p.name} isn't installed in this browser`);
  const res = await prov.connect();
  const pk = (res?.publicKey ?? prov.publicKey)?.toString();
  if (!pk) throw new Error(`${p.name} didn't share an address`);
  const signed = await prov.signMessage(new TextEncoder().encode(MESSAGE), "utf8");
  const sig: Uint8Array = signed?.signature ?? signed;
  if (!(sig instanceof Uint8Array) || sig.length !== 64) throw new Error("The wallet returned an unexpected signature");
  const seed = new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(sig)));
  return { kp: Keypair.fromSeed(seed), wallet: pk };
}
