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
