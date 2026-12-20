# SHARP

**Every bet at the best price. Nobody sees it.**

The same prediction-market question often costs a different amount on Polymarket and on Kalshi. SHARP checks both venues, plus other SHARP users, and places each bet wherever it costs least, fees included. When two SHARP users take opposite sides, they are matched inside **MagicBlock's Private Ephemeral Rollup**, an Intel TDX enclave on Solana: no exchange fee, no wallet popup, and nothing on a public explorer. Winning bets are paid from **Polymarket's own result, which Jupiter writes onto Solana**.

Built for **MagicBlock Solana Blitz v11 · "Play the Market"**. Runs on Solana devnet with test dollars.

| | |
|---|---|
| Program (devnet) | [`2gV8RwVyX9VbsUiBEPXyFuoyAhJdWdAYDoikoNiofEKW`](https://explorer.solana.com/address/2gV8RwVyX9VbsUiBEPXyFuoyAhJdWdAYDoikoNiofEKW?cluster=devnet) |
| Router + keeper | Cloudflare Worker, [`/api/health`](https://sharp-router.mycourses784.workers.dev/api/health) |
| Rollup | MagicBlock Private Ephemeral Rollup, TEE validator `MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo` |
| Markets | 77 questions listed on both venues: NBA, NFL and NHL games, 2028 Democratic nominee, January 2027 Fed decision |

---

## How a bet works

```mermaid
sequenceDiagram
    autonumber
    actor U as You
    participant App as SHARP app
    participant R as Router (Cloudflare)
    participant ER as MagicBlock Private ER (TEE)
    participant S as Solana

    U->>App: Connect (wallet signature or practice wallet)
    App->>ER: open_wallet: private wallet, readable only by your key
    U->>App: "Bet $10 on Ravens"
    App->>R: quote: price every route for $10
    R-->>App: SHARP $0.438 · Polymarket $0.449 · Kalshi $0.458 (fees in)
    alt SHARP is cheapest
        App->>ER: place: matched against the other side in ~0.5 s
    else Polymarket or Kalshi is cheaper
        App->>ER: place a resting order at that venue's price
        App->>R: route: fill it at the venue's live price
    end
    Note over S: The game ends. Jupiter writes Polymarket's result on Solana
    R->>S: read the result account (owner, address, outcome byte)
    R->>ER: settle + payout: winners paid, unfilled orders refunded
```

1. **Every route is priced for your exact stake.** Polymarket through Jupiter Predict (walking Jupiter's order book, +2% builder fee), Kalshi (top of book plus its per-order fee), and SHARP's private book. The cheapest route wins, and the app says so even when it isn't SHARP.
2. **Opposite sides meet privately.** One YES share plus one NO share always pays exactly $1, so a YES at `p` matches a resting NO at `q` whenever `p + q ≥ $1`. The resting order keeps its price, the newcomer pays `$1 − q` and gets any difference back, and every matched share leaves exactly $1 in escrow.
3. **Nobody can see your bets.** Your wallet is an ephemeral account inside the enclave with a private permission naming only your key. The app has a button that asks the enclave for your wallet with a random key, and the enclave returns nothing.
4. **Payouts come from the real result.** When Polymarket resolves, Jupiter writes a result account on Solana. SHARP checks that account's owner, address and layout, reads the outcome byte, then pays every winner. Payouts are permissionless and can't pay twice.

## Architecture

```mermaid
flowchart LR
    subgraph Browser
        L[Landing page<br/>three.js railway]
        A[App<br/>markets · ticket · my bets · wallet]
        K[(SHARP key<br/>derived from one<br/>wallet signature)]
    end
    subgraph Cloudflare["Cloudflare Worker + Durable Object"]
        RT[Router API]
        KP[Keeper loop<br/>every 2 s]
        H[(Price history)]
    end
    subgraph MB["MagicBlock Private Ephemeral Rollup (Intel TDX)"]
        W[Wallets<br/>owner-only]
        B[Order books<br/>keeper-only]
    end
    subgraph Venues
        J[Jupiter Predict<br/>Polymarket]
        KA[Kalshi]
    end
    SOL[(Solana:<br/>Polymarket result accounts)]

    A -- quotes, routes --> RT
    A -- place / cancel, signed by K --> MB
    RT -- live prices --> J & KA
    KP -- open books, sync fills, settle, pay --> MB
    KP -- verify result --> SOL
    RT --- H
```

| Part | Where | What it does |
|---|---|---|
| `programs/sharp` | Anchor program, runs in the rollup | Order books, private wallets, matching, settlement, payouts |
| `shared/chain.ts` | Used by app, router and scripts | TEE auth, transaction sending, error decoding, account decoders |
| `server/src` | Router + keeper (shared code) | Market catalog, live venue prices, quotes, venue desk, keeper |
| `worker/` | Cloudflare Durable Object | Runs the router and keeper 24/7, one small job per alarm |
| `web/` | Vite + React + three.js | Landing page at `/`, app at `/app` |

More detail: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## How SHARP uses MagicBlock

- **Private Ephemeral Rollup.** Books and wallets are created inside the TEE rollup as ephemeral accounts (`EphemeralAccount::new(...).create(len)`), so they never exist on the base layer and every trade runs at rollup speed. Wallet opens take about 0.5 s and matches about 0.5 s, measured from the browser.
- **Private permissions.** Each account gets an `EphemeralMembers` permission with `is_private: true`. A wallet's only member is its owner; a book's only member is the keeper. Anyone else reading through the TEE RPC gets nothing back, and the app demonstrates this live.
- **TEE auth.** Every client gets an auth token from the TEE endpoint by signing a challenge, then sends transactions with no fee payer balance needed. Bets never need a wallet popup.
- **Delegated hub.** A global hub account is delegated to the TEE validator and counts books, wallets, bets and matches.
- **Private Payments (mainnet plan).** Real balances would be funded with USDC through MagicBlock Private Payments, so deposits don't link a public wallet to bets either.

## Try it (60 seconds)

1. Open the app and choose **Use a practice wallet**: a devnet test wallet made in your browser, with $1,000 in test dollars. A devnet wallet such as Phantom works the same way: sign one message and the same SHARP account opens on any device.
2. Pick any market. The ticket prices SHARP, Polymarket and Kalshi for your stake and marks the best. Buy: it matches in under a second.
3. **Bet against yourself:** open `/app?account=b` in a second tab, place a resting YES ("Wait for a SHARP match"), then take the NO in the first tab. Tab B's bet turns to "Matched" by itself.
4. **Take an outside price:** find a side marked "on Polymarket" and buy. Anything SHARP's book can do cheaper fills there first; the rest fills at Polymarket's live price. My bets shows the split.
5. **Try to peek:** on Wallet, press "Read my wallet as a stranger". The enclave refuses.

## Run it locally

Requirements: Node 20+, Rust with Solana's `cargo build-sbf` (SBPF v3 for devnet).

```bash
npm install && (cd web && npm install) && (cd worker && npm install)

cargo test -p sharp --lib        # order-book unit tests (engine.rs)
npx tsx scripts/e2e.ts           # 22 checks on devnet's private rollup: privacy, match, cancel, settle, payout
npx tsx scripts/settle-test.ts   # settles a book from a real, already-resolved Polymarket market

cd web && npx vite               # landing on :5200, app on :5200/app
                                 # /api goes to the deployed router; set SHARP_API=http://127.0.0.1:8787 to use a local one
npx tsx server/src/main.ts       # optional: local router + keeper on :8787 (needs the keeper key)
```

Rebuild the market list: `npx tsx server/src/catalog.ts` (writes `shared/markets.json`).

### Deploy

| What | How |
|---|---|
| Program | `scripts/deploy.sh` builds with `--arch v3`, deploys, verifies the on-chain bytes and copies the IDL to `shared/idl/` |
| Hub and books | `npx tsx scripts/admin.ts hub` once; the keeper opens books for new markets by itself |
| Router + keeper | `cd worker && npx wrangler secret put ADMIN_KEY && npx wrangler deploy` |
| Site | Static build of `web/` (`npx vite build`), with `/api/*` proxied to the Worker |

## Devnet today, mainnet next

| | Devnet build (this repo) | Mainnet |
|---|---|---|
| Money | $1,000 test dollars per wallet | USDC funded through MagicBlock Private Payments |
| SHARP vs SHARP | Real matching in the private rollup | Same |
| Polymarket / Kalshi cheaper | A "venue desk" fills the bet at that venue's live all-in price | A real Jupiter Predict order (Polymarket) or a DFlow order (Kalshi, needs a DFlow key) |
| Settlement | Devnet can't read mainnet accounts, so the keeper checks the mainnet result account (owner, address, outcome byte) and copies the outcome with `settle_mirror`; the account address stays on the book for anyone to check | `settle` reads the result account directly |
| Instant liquidity | A devnet "house maker" (the keeper's wallet) quotes both sides just inside Polymarket's price | Real users and venue routing |

What the keeper can and can't do: it reads order books (it has to, to match and settle) and it never sees wallets.

## Repository

```
programs/sharp/src
  engine.rs      order book: place, sync, cancel, payout (+ unit tests)
  lib.rs         instructions, ephemeral accounts, permissions, settlement
  state.rs       account layouts
shared/          chain client, IDL, market catalog
server/src       catalog, quotes, keeper, router (shared by Node and the Worker)
worker/          Cloudflare Durable Object that runs the router + keeper
web/src
  world/         three.js landing world
  ui/            landing page, logo
  app/           the app: markets, market page + ticket, my bets, wallet, charts
scripts/         deploy, admin, end-to-end and settlement tests
docs/            architecture notes
```

## License

MIT, see [LICENSE](LICENSE). Not affiliated with Polymarket, Kalshi, Jupiter or DFlow.
