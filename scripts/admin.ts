// Admin setup, devnet. Usage:
//   npx tsx scripts/admin.ts hub [prefundSOL]   create the hub, prefund it, hand it to the TEE
//   npx tsx scripts/admin.ts book <market> [closeTs]
import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { SharpClient, hubPda, DELEGATION_PROGRAM_ID } from "../shared/chain";
import { ADMIN_KEY, loadKey } from "./common";

const c = new SharpClient(loadKey(ADMIN_KEY));
const [cmd, a1, a2] = process.argv.slice(2);
if (cmd === "hub") {
  const info = await c.base.getAccountInfo(hubPda());
  if (!info) {
    const sig = await c.sendBase([c.initHubIx(Math.round(Number(a1 ?? 0.3) * LAMPORTS_PER_SOL)), c.delegateHubIx()]);
    console.log("hub created + delegated", hubPda().toBase58(), sig);
  } else console.log("hub exists, owner", info.owner.toBase58(), info.owner.equals(DELEGATION_PROGRAM_ID) ? "(delegated)" : "");
} else if (cmd === "book") {
  const r = await c.sendEr([c.openBookIx(a1, Number(a2 ?? 0))]);
  console.log("book", a1, r);
} else console.log("usage: hub [prefundSOL] | book <market> [closeTs]");
