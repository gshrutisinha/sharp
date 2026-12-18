// Runs the keeper's real settlement path against a Polymarket market that already resolved:
// Jupiter API → mainnet result account (owner, PDA, outcome byte) → bind + settle → payout.
import { Keypair } from "@solana/web3.js";
import { SharpClient, ONE, YES, NO } from "../shared/chain";
import { Keeper } from "../server/src/keeper";
import type { Market } from "../server/src/catalog";
import { ADMIN_KEY, loadKey } from "./common";

const admin = new SharpClient(loadKey(ADMIN_KEY));
const id = `st-${Date.now().toString(36)}`;
const m: Market = { id, group: "test", question: "resolved market", yes: "Yes", no: "No", closesAt: Math.floor(Date.now() / 1000) + 3600, poly: { eventId: "x", yes: "POLY-1919425", no: "POLY-1919425", noIsBuyNo: true }, kalshi: { event: "x", yes: "x", no: "x" } };
await admin.sendEr([admin.openBookIx(id, 0)]);
const a = new SharpClient(Keypair.generate());
const b = new SharpClient(Keypair.generate());
await a.sendEr([a.openWalletIx()]);
await b.sendEr([b.openWalletIx()]);
await a.sendEr([a.placeIx(id, YES, 300_000, 50, true)]);
await b.sendEr([b.placeIx(id, NO, 700_000, 50, false)]);
m.closesAt = Math.floor(Date.now() / 1000) - 1; // market "closed"
const k = new Keeper(admin, () => [m]);
await k.readBooks();
await k.settle(); // asks Jupiter, verifies the mainnet result account, binds + settles
await k.readBooks();
const book = k.books.get(id)!;
console.log("book", book.status, "outcome", book.outcome === YES ? "YES" : book.outcome === NO ? "NO" : "-", "result", book.resultKey);
await k.settle(); // pays everyone
const [wa, wb] = [await a.fetchWallet(), await b.fetchWallet()];
console.log("YES holder", (wa!.balance / ONE).toFixed(2), wa!.bets[0].status, "| NO holder", (wb!.balance / ONE).toFixed(2), wb!.bets[0].status);
