import { useState } from "react";
import { Keypair, PublicKey } from "@solana/web3.js";
import { SharpClient, walletPda, PROGRAM_ID } from "@shared/chain";
import { useStore, usd, refill, toast, short, me } from "./store";

export function WalletPage() {
  const wallet = useStore((s) => s.wallet);
  const account = useStore((s) => s.account);
  const [busy, setBusy] = useState(false);
  const [peek, setPeek] = useState<null | "busy" | { stranger: string; got: string; refused: boolean; ms: number }>(null);
  const pda = walletPda(new PublicKey(me)).toBase58();

  const avail = wallet?.balance ?? 0;
  const waiting = wallet?.locked ?? 0;
  const inBets = (wallet?.bets ?? []).filter((b) => b.status === "filled" || b.status === "open").reduce((n, b) => n + b.cost, 0);
  const total = avail + waiting + inBets || 1;
  const low = wallet ? avail + waiting < 5e6 : false;

  async function tryPeek() {
    setPeek("busy");
    const t0 = performance.now();
    try {
      const stranger = new SharpClient(Keypair.generate());
      const conn = await stranger.teeConn();
      const info = await conn.getAccountInfo(walletPda(new PublicKey(me)));
      setPeek({ stranger: stranger.publicKey.toBase58(), got: info ? `${info.data.length} bytes (unexpected)` : "Nothing. The enclave won't show it.", refused: !info, ms: Math.round(performance.now() - t0) });
    } catch (e: any) {
      setPeek({ stranger: "—", got: `Refused: ${e.message}`, refused: true, ms: Math.round(performance.now() - t0) });
    }
  }

  return (
    <div className="page wl">
      <div className="page-head">
        <div>
          <h1>Wallet</h1>
          <p className="sub">Your money sits in a private wallet inside MagicBlock's sealed enclave (Intel TDX). Only your SHARP key can read it.</p>
        </div>
      </div>

      <div className="wl-grid">
        <div className="card wl-bal">
          <span className="muted">Total</span>
          <b className="wl-big">{wallet ? usd(avail + waiting + inBets) : "—"}</b>
          <div className="stack" aria-label="Where your money is">
            <i className="a" style={{ width: `${(avail / total) * 100}%` }} />
            <i className="w" style={{ width: `${(waiting / total) * 100}%` }} />
            <i className="b" style={{ width: `${(inBets / total) * 100}%` }} />
          </div>
          <ul className="stack-key">
            <li>
              <i className="a" />
              Available to bet<b>{usd(avail)}</b>
            </li>
            <li>
              <i className="w" />
              In waiting orders<b>{usd(waiting)}</b>
            </li>
            <li>
              <i className="b" />
              In matched bets<b>{usd(inBets)}</b>
            </li>
          </ul>
          <div className="wl-actions">
            <button
              className="ax-btn lime"
              disabled={busy || !low}
              title={low ? "" : "Available when your balance drops under $5"}
              onClick={async () => {
                setBusy(true);
                try {
                  await refill();
                  toast("Added $1,000 in test dollars");
                } catch (e: any) {
                  toast(e.message, "err");
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? "Adding…" : "Get $1,000 test dollars"}
            </button>
            <a className="ax-btn ghost" href="#markets">
              Place a bet
            </a>
          </div>
          <p className="muted small">Devnet: these are test dollars ({wallet ? usd(wallet.deposited) : "—"} received so far). On mainnet this wallet is funded with USDC through MagicBlock Private Payments.</p>
        </div>

        <div className="card">
          <h3>Account</h3>
          <ul className="facts">
            <li>
              <span>Signed in with</span>
              <b>{account?.source === "wallet" ? `${account.walletName} · ${short(account.wallet)}` : "Practice wallet (this browser)"}</b>
            </li>
            <li>
              <span>SHARP key</span>
              <button
                className="ax-link mono"
                onClick={() => {
                  navigator.clipboard?.writeText(me);
                  toast("SHARP key copied");
                }}
              >
                {short(me)} · copy
              </button>
            </li>
            <li>
              <span>Private wallet</span>
              <code>{short(pda)}</code>
            </li>
            <li>
              <span>Runs on</span>
              <b>MagicBlock private rollup · Solana devnet</b>
            </li>
          </ul>
          <div className="links">
            <a href={`https://explorer.solana.com/address/${me}?cluster=devnet`} target="_blank" rel="noreferrer">
              Your key on Solana Explorer ↗
            </a>
            <a href={`https://explorer.solana.com/address/${PROGRAM_ID.toBase58()}?cluster=devnet`} target="_blank" rel="noreferrer">
              SHARP program ↗
            </a>
          </div>
        </div>

        <div className="card wl-privacy">
          <h3>Who can see what</h3>
          <div className="who">
            <div>
              <span className="who-i you">You</span>
              <p>Your balance, every bet, every fill.</p>
            </div>
            <div>
              <span className="who-i keeper">SHARP</span>
              <p>The order book, to match and settle. Never your wallet.</p>
            </div>
            <div>
              <span className="who-i anyone">Anyone</span>
              <p>Nothing. Not on an explorer, not over RPC.</p>
            </div>
          </div>
          <div className="peek">
            <div>
              <b>Test it yourself</b>
              <p className="muted small">Make a random key and ask the enclave for your wallet.</p>
            </div>
            <button className="ax-btn ghost" onClick={tryPeek} disabled={peek === "busy"}>
              {peek === "busy" ? "Asking as a stranger…" : "Read my wallet as a stranger"}
            </button>
          </div>
          {peek && peek !== "busy" && (
            <div className={`peek-out ${peek.refused ? "ok" : "bad"}`}>
              <div>
                <span>Stranger</span>
                <code>{peek.stranger === "—" ? "—" : short(peek.stranger)}</code>
              </div>
              <div>
                <span>Asked for</span>
                <code>{short(pda)} (your wallet)</code>
              </div>
              <div>
                <span>Got back</span>
                <b>{peek.got}</b>
              </div>
              <small className="muted">answered in {peek.ms} ms</small>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
