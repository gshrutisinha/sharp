import "./polyfill";
import { useEffect, useMemo, useRef, useState } from "react";
import { Logo, Mark } from "../ui/Logo";
import { useStore, getState, loadWallet, loadMarkets, openWallet, restoreAccount, startWithBrowserKey, startWithWalletKey, signOut, usd, toast, short, accountName, me, type Side } from "./store";
import { WALLETS, connectAndDerive, type WalletProvider } from "./wallets";
import { Markets } from "./Markets";
import { MarketPage } from "./MarketPage";
import { MyBets } from "./MyBets";
import { WalletPage } from "./WalletPage";
import "./app.css";

type Route = { page: "markets" } | { page: "market"; id: string; side: Side } | { page: "bets" } | { page: "wallet" };
function parse(): Route {
  const h = location.hash.replace(/^#\/?/, "");
  const [a, b, c] = h.split("/");
  if (a === "m" && b) return { page: "market", id: decodeURIComponent(b), side: c === "no" ? "no" : "yes" };
  if (a === "bets") return { page: "bets" };
  if (a === "wallet" || a === "balance") return { page: "wallet" };
  return { page: "markets" };
}

export default function App() {
  const [route, setRoute] = useState<Route>(parse());
  const account = useStore((s) => s.account);
  const ready = useStore((s) => s.ready);
  const hasWallet = useStore((s) => s.hasWallet);
  const t = useStore((s) => s.toast);
  const [setup, setSetup] = useState(false);

  useEffect(() => {
    restoreAccount();
    loadMarkets();
    const id = setInterval(loadMarkets, 8000);
    const onHash = () => {
      setRoute(parse());
      window.scrollTo({ top: 0 });
    };
    window.addEventListener("hashchange", onHash);
    return () => {
      clearInterval(id);
      window.removeEventListener("hashchange", onHash);
    };
  }, []);
  useEffect(() => {
    if (account) loadWallet();
  }, [account?.key]);
  // the connect flow stays on screen from the first step until the private wallet is open
  useEffect(() => {
    if (ready && (!account || hasWallet === false)) setSetup(true);
  }, [ready, account, hasWallet]);

  return (
    <div className="ax">
      <TopBar route={route} signedIn={!!account && !setup} />
      <main className="ax-main">
        {setup ? (
          <Connect onDone={() => setSetup(false)} />
        ) : !account || hasWallet !== true ? (
          <div className="ax-loading">
            <div className="cn-spinner" />
            <p>Reading your private wallet from MagicBlock's enclave…</p>
          </div>
        ) : route.page === "market" ? (
          <MarketPage id={route.id} side={route.side} />
        ) : route.page === "bets" ? (
          <MyBets />
        ) : route.page === "wallet" ? (
          <WalletPage />
        ) : (
          <Markets />
        )}
      </main>
      {t && (
        <div className={`ax-toast ${t.kind}`} role="status" onClick={() => toast("")}>
          <span className="ax-toast-dot" />
          {t.text}
        </div>
      )}
    </div>
  );
}

function TopBar({ route, signedIn }: { route: Route; signedIn: boolean }) {
  const wallet = useStore((s) => s.wallet);
  const live = useMemo(() => wallet?.bets.filter((b) => b.status === "open" || b.status === "filled").length ?? 0, [wallet]);
  const tabs: [string, string, boolean][] = [
    ["#markets", "Markets", route.page === "markets" || route.page === "market"],
    ["#bets", "My bets", route.page === "bets"],
    ["#wallet", "Wallet", route.page === "wallet"],
  ];
  return (
    <header className="ax-top">
      <div className="ax-top-in">
        <a href="/" className="ax-logo" aria-label="SHARP home">
          <Logo size={30} />
        </a>
        {signedIn && (
          <nav className="ax-tabs" aria-label="App sections">
            {tabs.map(([h, label, on]) => (
              <a key={h} href={h} className={on ? "on" : ""} aria-current={on ? "page" : undefined}>
                {label}
                {h === "#bets" && live > 0 && <span className="ax-count">{live}</span>}
              </a>
            ))}
          </nav>
        )}
        <div className="ax-right">
          <span className="ax-net" title="Bets run inside MagicBlock's private rollup on Solana devnet">
            <i /> Devnet · private rollup
          </span>
          {signedIn && <AccountButton />}
        </div>
      </div>
    </header>
  );
}

function AccountButton() {
  const wallet = useStore((s) => s.wallet);
  const account = useStore((s) => s.account)!;
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, []);
  const label = account.source === "wallet" ? short(account.wallet) : "Practice wallet";
  return (
    <div className="ax-acc" ref={ref}>
      <button className="ax-acc-btn" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu">
        <span className="ax-acc-bal">{wallet ? usd(wallet.balance) : "…"}</span>
        <span className="ax-acc-id">
          <span className={`ax-avatar ${account.source}`}>{account.source === "wallet" ? account.walletName[0] : <Mark size={20} />}</span>
          <span className="ax-acc-name">{accountName ? `${label} · ${accountName}` : label}</span>
        </span>
      </button>
      {open && (
        <div className="ax-menu" role="menu">
          <div className="ax-menu-head">
            <span>Private balance</span>
            <b>{wallet ? usd(wallet.balance) : "—"}</b>
            {wallet && wallet.locked > 0 && <small>+ {usd(wallet.locked)} in waiting orders</small>}
          </div>
          <dl className="ax-menu-rows">
            <div>
              <dt>Signed in with</dt>
              <dd>{account.source === "wallet" ? `${account.walletName} · ${short(account.wallet)}` : "Practice wallet (this browser)"}</dd>
            </div>
            <div>
              <dt>SHARP key</dt>
              <dd>
                <button
                  className="ax-link"
                  onClick={() => {
                    navigator.clipboard?.writeText(me);
                    toast("SHARP key copied");
                  }}
                >
                  {short(me)} · copy
                </button>
              </dd>
            </div>
          </dl>
          <a className="ax-menu-item" href="#wallet" onClick={() => setOpen(false)}>
            Wallet & privacy
          </a>
          <a className="ax-menu-item" href={`https://explorer.solana.com/address/${me}?cluster=devnet`} target="_blank" rel="noreferrer">
            View key on Solana Explorer ↗
          </a>
          <button
            className="ax-menu-item danger"
            onClick={() => {
              setOpen(false);
              signOut();
            }}
          >
            {account.source === "wallet" ? "Disconnect" : "Sign out"}
          </button>
          {account.source === "browser" && <p className="ax-menu-note">A practice wallet lives only in this browser. Connect a devnet wallet like Phantom to use the same account on any device.</p>}
        </div>
      )}
    </div>
  );
}

// ── connect: pick a wallet (or none), sign once, open the private wallet ──
function Connect({ onDone }: { onDone: () => void }) {
  const account = useStore((s) => s.account);
  const [step, setStep] = useState<"pick" | "sign" | "open" | "done">(account ? "open" : "pick");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const installed = useMemo(() => WALLETS.map((w) => ({ w, ok: !!w.get() })), []);

  async function open() {
    setStep("open");
    setErr(null);
    // an account this wallet made before already has its private wallet
    await loadWallet();
    if (getState().hasWallet) return finish();
    setBusy("open");
    try {
      const r = await openWallet();
      toast(`Private wallet ready in ${r.ms} ms`);
      finish();
    } catch (e: any) {
      setErr(`Couldn't open it: ${e.message}`);
    } finally {
      setBusy(null);
    }
  }
  function finish() {
    setStep("done");
    setTimeout(onDone, 700);
  }

  async function viaWallet(p: WalletProvider) {
    if (!p.get()) return window.open(p.url, "_blank", "noopener");
    setErr(null);
    setBusy(p.id);
    setStep("sign");
    try {
      const { kp, wallet } = await connectAndDerive(p);
      startWithWalletKey(kp, wallet, p.name);
      setBusy(null);
      await open();
    } catch (e: any) {
      setBusy(null);
      setStep("pick");
      setErr(/reject|denied|cancel|closed/i.test(e.message) ? "Cancelled in the wallet. Nothing was signed." : e.message);
    }
  }

  async function viaBrowser() {
    startWithBrowserKey();
    await open();
  }

  const steps = ["Choose how to sign in", "Sign once", "Open your private wallet"];
  const at = step === "pick" ? 0 : step === "sign" ? 1 : step === "open" ? 2 : 3;

  return (
    <div className="cn">
      <section className="cn-pitch">
        <p className="eyebrow">SHARP · devnet</p>
        <h1>
          Bet at the best price.
          <br />
          <em>Keep it to yourself.</em>
        </h1>
        <p className="cn-lede">For every bet, SHARP compares Polymarket, Kalshi and other SHARP users and places it wherever it costs least. Your balance and bets live in MagicBlock's sealed enclave, where only you can read them.</p>
        <ul className="cn-points">
          <li>
            <span>1</span>
            <div>
              <b>Sign once, then no popups.</b> Your wallet signs one message to create your SHARP key. Every bet after that is instant.
            </div>
          </li>
          <li>
            <span>2</span>
            <div>
              <b>$1,000 in test dollars</b> to start. Nothing here uses real money.
            </div>
          </li>
          <li>
            <span>3</span>
            <div>
              <b>Private by default.</b> Nothing about your bets shows on a public explorer.
            </div>
          </li>
        </ul>
      </section>

      <section className="cn-card" aria-live="polite">
        <ol className="cn-steps">
          {steps.map((s, i) => (
            <li key={s} className={i < at ? "done" : i === at ? "now" : ""}>
              <span>{i < at ? "✓" : i + 1}</span>
              {s}
            </li>
          ))}
        </ol>

        {step === "pick" && (
          <>
            <h2>Connect a wallet</h2>
            <p className="cn-sub">Same wallet, same SHARP account, on any device.</p>
            <div className="cn-wallets">
              {installed.map(({ w, ok }) => (
                <button key={w.id} className="cn-wallet" onClick={() => viaWallet(w)} disabled={!!busy}>
                  <span className={`cn-wicon ${w.id}`}>{w.icon}</span>
                  <span className="cn-wname">{w.name}</span>
                  <span className={`cn-wtag ${ok ? "ok" : ""}`}>{ok ? "Detected" : "Install ↗"}</span>
                </button>
              ))}
            </div>
            <div className="cn-or">
              <span>or</span>
            </div>
            <button className="cn-browser" onClick={viaBrowser} disabled={!!busy}>
              <span>
                <b>Use a practice wallet</b>
                <small>A devnet test wallet made in this browser. Quickest way to try it.</small>
              </span>
              <i>→</i>
            </button>
          </>
        )}

        {step === "sign" && (
          <div className="cn-wait">
            <div className="cn-spinner" />
            <h2>Check your wallet</h2>
            <p className="cn-sub">Approve the connection, then sign the message "SHARP private account". It can't move funds or approve a transaction.</p>
          </div>
        )}

        {(step === "open" || step === "done") && (
          <div className="cn-wait">
            {busy === "open" ? <div className="cn-spinner" /> : <div className={`cn-check ${step === "done" ? "ok" : ""}`}>{step === "done" ? "✓" : <Mark size={48} />}</div>}
            <h2>{step === "done" ? "You're in" : busy === "open" ? "Opening your private wallet…" : "Open your private wallet"}</h2>
            <p className="cn-sub">{step === "done" ? "Loading markets." : "It's created inside MagicBlock's enclave on Solana devnet, readable only by your key, with $1,000 in test dollars."}</p>
            {!busy && step === "open" && (
              <button className="ax-btn lime big wide" onClick={open}>
                Open private wallet
              </button>
            )}
          </div>
        )}

        {err && (
          <p className="cn-err" role="alert">
            {err}
          </p>
        )}
        <p className="cn-fine">
          Devnet demo with test dollars · <a href="/">How SHARP works</a>
        </p>
      </section>
    </div>
  );
}
