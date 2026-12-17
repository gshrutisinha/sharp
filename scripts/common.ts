import { Keypair } from "@solana/web3.js";
import fs from "fs";
import os from "os";
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const loadKey = (path: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.replace(/^~/, os.homedir()), "utf8"))));
export const ADMIN_KEY = process.env.SHARP_ADMIN_KEY ?? "~/.config/solana/range-devnet.json";
/** Throwaway keys kept in scripts/.tmp so repeated runs reuse them. */
export function tmpKey(name: string): Keypair {
  const dir = new URL("./.tmp/", import.meta.url).pathname;
  fs.mkdirSync(dir, { recursive: true });
  const f = `${dir}${name}.json`;
  if (fs.existsSync(f)) return loadKey(f);
  const k = Keypair.generate();
  fs.writeFileSync(f, JSON.stringify(Array.from(k.secretKey)));
  return k;
}
