// End-to-end on devnet's TEE rollup: two users bet opposite sides, match privately,
// the book settles, both are paid. Run: npx tsx scripts/e2e.ts
import { Keypair } from "@solana/web3.js";
import { SharpClient, ONE, YES, NO, walletPda, bookPda, POLY_RESULT_PROGRAM, polyResultPda } from "../shared/chain";
import { ADMIN_KEY, loadKey, sleep } from "./common";

let pass = 0;
const ok = (cond: unknown, what: string) => {
  if (!cond) throw new Error(`FAIL: ${what}`);
  pass++;
  console.log(`  ✓ ${what}`);
};

const admin = new SharpClient(loadKey(ADMIN_KEY));
const alice = new SharpClient(Keypair.generate());
const bob = new SharpClient(Keypair.generate());
const market = `e2e-${Date.now().toString(36)}`;

console.log("book", market);
await admin.sendEr([admin.openBookIx(market, 0)]);
ok(true, "keeper opened a private book");

for (const [n, c] of [["alice", alice], ["bob", bob]] as const) {
  await c.sendEr([c.openWalletIx()]);
  const w = await c.fetchWallet();
  ok(w && w.balance === 1000 * ONE, `${n} opened a wallet with $1,000 test money`);
}

// privacy: nobody but the owner can read a wallet, nobody but the keeper a book
const bobTee = await bob.teeConn();
ok((await bobTee.getAccountInfo(walletPda(alice.publicKey))) === null, "bob cannot read alice's wallet");
ok((await bobTee.getAccountInfo(bookPda(market))) === null, "bob cannot read the order book");
const aliceTee = await alice.teeConn();
ok((await aliceTee.getAccountInfo(bookPda(market))) === null, "alice cannot read the order book");

// alice rests YES 208 @ 4.8c
const a = await alice.sendEr([alice.placeIx(market, YES, 48_000, 208, true)]);
let aw = (await alice.fetchWallet())!;
ok(aw.locked === 48_000 * 208 && aw.bets[0].status === "open", `alice rests YES 208 @ 4.8¢ (${a.ms} ms)`);

// bob takes NO up to 96c: matches alice at 95.2c
const b = await bob.sendEr([bob.placeIx(market, NO, 960_000, 208, false)]);
let bw = (await bob.fetchWallet())!;
ok(bw.bets[0].filled === 208 && bw.bets[0].cost === 952_000 * 208, `bob's NO matched instantly at 95.2¢ (${b.ms} ms)`);
ok(bw.balance === 1000 * ONE - 952_000 * 208, "bob paid 95.2¢, not his 96¢ limit");

const [book] = await admin.fetchBooks([market]);
ok(book && book.escrow === 208 * ONE && book.volume === 208, "keeper sees $208 in escrow for 208 matched shares");

await admin.sendEr([admin.syncIx(market, alice.publicKey)]);
aw = (await alice.fetchWallet())!;
ok(aw.bets[0].filled === 208 && aw.locked === 0, "keeper synced alice's fill into her wallet");

// a second resting order, cancelled
await alice.sendEr([alice.placeIx(market, YES, 30_000, 100, true)]);
aw = (await alice.fetchWallet())!;
const resting = aw.bets.find((x) => x.status === "open")!;
await alice.sendEr([alice.cancelIx(market, resting.orderId)]);
aw = (await alice.fetchWallet())!;
ok(aw.locked === 0 && aw.bets.some((x) => x.status === "cancelled"), "alice cancelled a resting order and got $3 back");

// errors come back readable
try {
  await bob.sendEr([bob.placeIx(market, YES, 500_000, 100_000, true)]);
  ok(false, "overspend rejected");
} catch (e: any) {
  ok(/Not enough balance/.test(e.message), `overspend rejected: "${e.message}"`);
}

// settle: a real (already resolved) Polymarket result account on mainnet
const realResult = polyResultPda("2409b93f880a775b9f7de17ad0708e34");
ok(realResult.toBase58() === "Ambmz3q67YcvoW5Z5FHmdnHN4FisScUZWSBy4yXYHTZq", "result PDA derivation matches Jupiter's account");
await admin.sendEr([admin.bindResultIx(market, realResult)]);
try {
  await bob.sendEr([bob.settleIx(market, POLY_RESULT_PROGRAM)]);
  ok(false, "settle with a wrong account rejected");
} catch (e: any) {
  ok(/Result account/.test(e.message), "settle with a wrong result account rejected");
}
await admin.sendEr([admin.settleMirrorIx(market, YES)]);
ok(true, "keeper mirrored the mainnet outcome (YES) onto the devnet book");

await bob.sendEr([bob.payoutIx(market, alice.publicKey), bob.payoutIx(market, bob.publicKey)]);
aw = (await alice.fetchWallet())!;
bw = (await bob.fetchWallet())!;
ok(aw.balance === 1000 * ONE - 48_000 * 208 + 208 * ONE, `alice was paid $208 (balance $${(aw.balance / ONE).toFixed(2)})`);
ok(aw.bets.some((x) => x.status === "won" && x.payout === 208 * ONE), "alice's bet shows WON");
ok(bw.bets[0].status === "lost", "bob's bet shows LOST");
ok(aw.balance + bw.balance === 2000 * ONE, "no money created or lost: $2,000 in, $2,000 out");
await bob.sendEr([bob.payoutIx(market, alice.publicKey)]);
ok((await alice.fetchWallet())!.balance === aw.balance, "paying twice pays nothing");
const [after] = await admin.fetchBooks([market]);
ok(after && after.escrow === 0 && after.status === "settled", "book settled with empty escrow");

await sleep(10);
console.log(`\n${pass} checks passed`);
