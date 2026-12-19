import { lazy, Suspense, useEffect, useRef, useState } from "react";
import Lenis from "lenis";
import { Logo, Mark } from "./Logo";
import { scroll, span } from "../world/core";
import { SNAPSHOT, QUESTION, fetchLive, gapPct, cheaper, type Pair } from "../data/prices";
import type { WorldPrices } from "../world/World";
import "./landing.css";

const World = lazy(() => import("../world/World"));
const APP_URL = "/app";
// prices are per share, shown in dollars
const cents = (x: number) => `$${x.toFixed(3)}`;
const FALLBACK: WorldPrices = { sharp: 0.048, polymarket: 0.049, kalshi: 0.0714, name: "Kamala Harris" };

// chapters: [fade in from, fully in, start out, gone] in journey progress
const CHAPTERS: [number, number, number, number][] = [
  [-1, -1, 0.035, 0.075],
  [0.1, 0.13, 0.22, 0.25],
  [0.27, 0.3, 0.38, 0.41],
  [0.45, 0.48, 0.56, 0.59],
  [0.6, 0.63, 0.7, 0.73],
  [0.8, 0.83, 0.93, 0.965],
  [-1, -1, 0.02, 0.05], // hero ticker
];
const STOPS = [
  { p: 0, label: "Your bet" },
  { p: 0.3, label: "Best price" },
  { p: 0.55, label: "Private match" },
  { p: 0.86, label: "Paid" },
];

function useLive() {
  const [pairs, setPairs] = useState<Pair[]>(SNAPSHOT);
  const [live, setLive] = useState(false);
  const [prices, setPrices] = useState<WorldPrices>(FALLBACK);
  useEffect(() => {
    const ac = new AbortController();
    const load = async () => {
      const p = await fetchLive(ac.signal);
      if (p) {
        setPairs(p);
        setLive(true);
      }
      try {
        const d = await fetch("/api/markets", { signal: ac.signal }).then((r) => r.json());
        // the scene's example: a live 2028 market where SHARP really is the cheapest route
        const ok = (m: any) => m.group === "2028" && m.yesSide?.best === "sharp" && m.yesSide.allIn.polymarket && m.yesSide.allIn.kalshi && m.yesSide.allIn.sharp > 0.02;
        const m = d.markets.find((x: any) => x.id === "dem28-harris" && ok(x)) ?? d.markets.find(ok);
        if (m) {
          const a = m.yesSide.allIn;
          setPrices({ polymarket: a.polymarket, kalshi: a.kalshi, sharp: a.sharp, name: m.question.replace(/ wins the 2028.*$/, "") });
        }
      } catch {
        /* router offline: keep the snapshot */
      }
    };
    load();
    const id = setInterval(load, 30000);
    return () => {
      ac.abort();
      clearInterval(id);
    };
  }, []);
  return { pairs, live, prices };
}

function Ticker({ pairs, live }: { pairs: Pair[]; live: boolean }) {
  const row = pairs.map((p) => {
    const c = cheaper(p);
    const lo = c === "poly" ? p.poly : p.kalshi;
    const hi = c === "poly" ? p.kalshi : p.poly;
    return (
      <span className="tk" key={p.name}>
        <b>{p.name}</b>
        <span className={`tk-best ${c}`}>
          {c === "poly" ? "Polymarket" : "Kalshi"} {cents(lo)}
        </span>
        <span className="tk-other">
          vs {c === "poly" ? "Kalshi" : "Polymarket"} {cents(hi)}
        </span>
        <span className="tk-save">save {Math.round((1 - lo / hi) * 100)}%</span>
      </span>
    );
  });
  return (
    <div className="ticker" aria-label="Live price gaps">
      <span className={`tk-live ${live ? "on" : ""}`}>{live ? "Live prices" : "Prices · Dec 18"}</span>
      <div className="tk-track">
        <div className="tk-run">
          {row}
          {row}
        </div>
      </div>
    </div>
  );
}

function GapTable({ pairs }: { pairs: Pair[] }) {
  const top = [...pairs].sort((a, b) => gapPct(b) - gapPct(a)).slice(0, 4);
  return (
    <div className="card gaps">
      <div className="gaps-row head">
        <span>YES on</span>
        <span>Polymarket</span>
        <span>Kalshi</span>
        <span>apart</span>
      </div>
      {top.map((p) => {
        const c = cheaper(p);
        return (
          <div className="gaps-row" key={p.name}>
            <span className="gn">{p.name}</span>
            <span className={c === "poly" ? "win" : ""}>{cents(p.poly)}</span>
            <span className={c === "kalshi" ? "win" : ""}>{cents(p.kalshi)}</span>
            <span className="gp">{gapPct(p).toFixed(0)}%</span>
          </div>
        );
      })}
      <p className="card-foot">{QUESTION} · price of one YES share</p>
    </div>
  );
}

function Routes({ prices }: { prices: WorldPrices }) {
  const rows = [
    { k: "sharp", name: "Another SHARP user", note: "no fee", v: prices.sharp },
    { k: "polymarket", name: "Polymarket", note: "via Jupiter, 2% fee in", v: prices.polymarket },
    { k: "kalshi", name: "Kalshi", note: "via DFlow, fee in", v: prices.kalshi },
  ].sort((a, b) => a.v - b.v);
  return (
    <div className="card routes">
      {rows.map((r, i) => (
        <div className={`rt ${i === 0 ? "best" : ""}`} key={r.k}>
          <span className={`rt-dot ${r.k}`} />
          <span className="rt-n">
            {r.name}
            <small>{r.note}</small>
          </span>
          <b>{cents(r.v)}</b>
          {i === 0 && <em>takes it</em>}
        </div>
      ))}
      <p className="card-foot">{prices.name} YES, all-in price per share{prices.name === FALLBACK.name && prices.sharp === FALLBACK.sharp ? " (example)" : ", live"}</p>
    </div>
  );
}

export default function Landing() {
  const { pairs, live, prices } = useLive();
  const journey = useRef<HTMLDivElement>(null);
  const chapters = useRef<(HTMLElement | null)[]>([]);
  const rail = useRef<HTMLDivElement>(null);
  const dot = useRef<HTMLSpanElement>(null);
  const worldWrap = useRef<HTMLDivElement>(null);
  const [solid, setSolid] = useState(false);
  const [lite] = useState(() => matchMedia("(max-width: 760px)").matches || (navigator.hardwareConcurrency ?? 8) <= 4);

  useEffect(() => {
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const lenis = reduce ? null : new Lenis({ lerp: 0.085, smoothWheel: true, wheelMultiplier: 0.9 });
    (window as any).__lenis = lenis;
    let raf = 0;
    let wasSolid = false;
    const update = () => {
      const el = journey.current;
      if (!el) return;
      const total = el.offsetHeight - innerHeight;
      const y = lenis ? lenis.scroll : scrollY;
      const p = Math.min(1, Math.max(0, (y - el.offsetTop) / total));
      scroll.p = p;
      if (reduce) scroll.smooth = p;
      // each chapter is either on or off; CSS animates the switch quickly (no half-faded text)
      chapters.current.forEach((c, i) => {
        if (!c) return;
        const [a, , , e] = CHAPTERS[i];
        const on = a < 0 ? p < e : p >= a && p < e;
        if (c.classList.contains("on") !== on) c.classList.toggle("on", on);
      });
      if (rail.current) rail.current.style.opacity = String(span(p, 0.06, 0.1) * (1 - span(p, 0.95, 0.99)));
      if (dot.current) dot.current.style.left = `${Math.min(1, p / 0.86) * 100}%`;
      const s = y > 40;
      if (s !== wasSolid) {
        wasSolid = s;
        setSolid(s);
      }
    };
    const loop = (t: number) => {
      lenis?.raf(t);
      update();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    // in-page links glide through Lenis too
    const onClick = (e: MouseEvent) => {
      const a = (e.target as HTMLElement).closest("a[href^='#']") as HTMLAnchorElement | null;
      if (!a || !journey.current) return;
      const id = a.getAttribute("href")!.slice(1);
      const j = journey.current;
      const target: number | HTMLElement | null = id === "top" ? 0 : id === "how" ? j.offsetTop + (j.offsetHeight - innerHeight) * 0.13 : document.getElementById(id);
      if (target === null) return;
      e.preventDefault();
      if (lenis) lenis.scrollTo(target, { duration: 2.4 });
      else if (typeof target === "number") scrollTo({ top: target });
      else target.scrollIntoView();
    };
    document.addEventListener("click", onClick);
    return () => {
      cancelAnimationFrame(raf);
      lenis?.destroy();
      document.removeEventListener("click", onClick);
    };
  }, []);

  const ch = (i: number) => (el: HTMLElement | null) => {
    chapters.current[i] = el;
  };

  return (
    <div className="lp">
      <div className="lp-world" ref={worldWrap} aria-hidden="true">
        <Suspense fallback={<div className="lp-world-wait" />}>
          <World prices={prices} lite={lite} />
        </Suspense>
      </div>
      <div className="lp-shade" aria-hidden="true" />

      <header className={`lp-nav ${solid ? "solid" : ""}`}>
        <a href="#top" className="lp-logo" aria-label="SHARP home">
          <Logo size={34} />
        </a>
        <nav>
          <a href="#how">How it works</a>
          <a href="#judges">For judges</a>
          <a className="lp-btn ink sm" href={APP_URL}>
            Open the app
          </a>
        </nav>
      </header>

      {/* the journey is tall and empty: the story is drawn in the fixed layer */}
      <div className="lp-journey" ref={journey} id="top" />

      <div className="lp-story">
        <section className="ch hero on" ref={ch(0)}>
          <p className="kicker">Prediction market router · Solana</p>
          <h1>
            The cheapest way
            <br />
            into any bet.
            <br />
            <em>Kept private.</em>
          </h1>
          <p className="lede">SHARP checks Polymarket, Kalshi and other SHARP users, then buys your bet wherever it's cheapest. No one else can see what you bet.</p>
          <div className="cta">
            <a className="lp-btn lime" href={APP_URL}>
              Place a bet
            </a>
            <a className="lp-btn glass" href="#how">
              See how it works ↓
            </a>
          </div>
        </section>

        <section className="ch right" ref={ch(1)}>
          <p className="kicker">
            <i>01</i> The problem
          </p>
          <h2>Same bet. Different price.</h2>
          <p>Polymarket and Kalshi often price the same outcome differently. Most people check one and overpay.</p>
          <GapTable pairs={pairs} />
        </section>

        <section className="ch" ref={ch(2)}>
          <p className="kicker">
            <i>02</i> The junction
          </p>
          <h2>The cheapest route wins.</h2>
          <p>SHARP prices every route with fees included and takes the cheapest. When that's Polymarket or Kalshi, it tells you.</p>
          <Routes prices={prices} />
        </section>

        <section className="ch right" ref={ch(3)}>
          <p className="kicker">
            <i>03</i> The match
          </p>
          <h2>Matched in private.</h2>
          <p>You want YES, someone wants NO. You're matched inside MagicBlock's private rollup in under a second, with no fee.</p>
          <div className="chips">
            <span>
              <b>~0.5 s</b> to match
            </span>
            <span>
              <b>$0</b> fee
            </span>
            <span>
              <b>0</b> popups
            </span>
          </div>
        </section>

        <section className="ch" ref={ch(4)}>
          <p className="kicker">
            <i>04</i> Nobody sees it
          </p>
          <h2>Not even we can see it.</h2>
          <p>Your balance and bets sit in a sealed enclave that only your key can open. Anyone else who asks gets nothing.</p>
          <div className="card peek">
            <div className="peek-top">
              <span className="peek-dot" /> a stranger asks the enclave for your wallet
            </div>
            <div className="peek-row">
              <span>Balance</span>
              <b>hidden</b>
            </div>
            <div className="peek-row">
              <span>Bets</span>
              <b>hidden</b>
            </div>
            <div className="peek-row">
              <span>On a public explorer</span>
              <b>nothing</b>
            </div>
          </div>
        </section>

        <section className="ch right" ref={ch(5)}>
          <p className="kicker">
            <i>05</i> Payout
          </p>
          <h2>Paid by the real result.</h2>
          <p>When Polymarket settles, the result lands on Solana. SHARP reads it and pays you. Nothing to claim.</p>
          <div className="card sum">
            <span>{prices.name.split(" ").pop()} wins</span>
            <span className="op">→</span>
            <span>{Math.floor(10 / prices.sharp)} × $1</span>
            <span className="op">=</span>
            <b>${Math.floor(10 / prices.sharp).toFixed(2)}</b>
          </div>
        </section>
      </div>

      <div className="lp-hero-tick on" ref={ch(6)}>
        <Ticker pairs={pairs} live={live} />
      </div>

      <div className="lp-rail" ref={rail} aria-hidden="true">
        <div className="rail-line">
          <span className="rail-dot" ref={dot} />
        </div>
        {STOPS.map((s) => (
          <span key={s.label} className="rail-stop" style={{ left: `${(s.p / 0.86) * 100}%` }}>
            {s.label}
          </span>
        ))}
      </div>

      <section className="lp-judges" id="judges">
        <div className="j-in">
          <p className="kicker">
            <i>60s</i> For judges
          </p>
          <h2>Check it in a minute.</h2>
          <ol>
            <li>
              <b>Open the app</b> and open your private wallet: $1,000 in test dollars, no wallet popup. Pick any question and SHARP prices all three routes for your stake.
            </li>
            <li>
              <b>Bet against yourself.</b> Open <code>/app?account=b</code> in a second tab, post a YES with "Wait for a match", then take the NO in the first tab. They match inside MagicBlock's private rollup.
            </li>
            <li>
              <b>Take an outside price.</b> Search "Harris": where Polymarket is cheaper, "Buy on Polymarket" fills at its live price. On devnet a desk takes the other side; on mainnet it's a Jupiter order.
            </li>
            <li>
              <b>Try to peek.</b> On Balance, "Try to read my wallet as a stranger" asks the enclave with a random key and gets nothing back.
            </li>
          </ol>
          <div className="built">
            {["MagicBlock Private Ephemeral Rollup", "Intel TDX", "Jupiter Predict", "Kalshi · DFlow", "Solana devnet"].map((x) => (
              <span key={x}>{x}</span>
            ))}
          </div>
          <a className="lp-btn lime big" href={APP_URL}>
            Open the app
          </a>
        </div>
      </section>

      <footer className="lp-foot">
        <div className="f-row">
          <div className="f-brand">
            <Mark size={38} />
            <p>
              Every bet at the best price.
              <br />
              Nobody sees it.
            </p>
          </div>
          <div className="f-cols">
            <div>
              <h4>Product</h4>
              <a href={APP_URL}>Open the app</a>
              <a href="#how">How it works</a>
              <a href="#judges">For judges</a>
            </div>
            <div>
              <h4>Built on</h4>
              <a href="https://magicblock.gg" target="_blank" rel="noreferrer">
                MagicBlock
              </a>
              <a href="https://jup.ag" target="_blank" rel="noreferrer">
                Jupiter
              </a>
              <a href="https://solana.com" target="_blank" rel="noreferrer">
                Solana
              </a>
            </div>
          </div>
        </div>
        <div className="f-word" aria-hidden="true">
          sharp
        </div>
        <p className="f-legal">Built for MagicBlock Solana Blitz v11. Devnet build with test dollars. Not affiliated with Polymarket, Kalshi, Jupiter or DFlow. Prices may be delayed.</p>
      </footer>
    </div>
  );
}
