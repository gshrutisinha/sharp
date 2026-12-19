import { useEffect, useMemo, useState } from "react";
import { YES, NO, ONE } from "@shared/chain";
import { useStore, client, quote, cents, pct, usd, toast, loadWallet, routeToVenue, fetchHistory, VENUE, GROUP_LABEL, me, type HistoryPoint, type MarketView, type RouteQuote, type Side, type Venue } from "./store";
import { PriceChart, type Series } from "./Chart";
import { closesIn, ago } from "./Markets";

const COLORS: Record<Venue, string> = { sharp: "var(--sharp)", polymarket: "var(--poly)", kalshi: "var(--kalshi)" };
const RANGES = [
  ["1H", 3600],
  ["1D", 86400],
  ["All", Infinity],
] as const;

export function MarketPage({ id, side }: { id: string; side: Side }) {
  const markets = useStore((s) => s.markets);
  const activity = useStore((s) => s.activity);
  const m = markets.find((x) => x.id === id);
  const [hist, setHist] = useState<HistoryPoint[]>([]);
  const [range, setRange] = useState<number>(Infinity);

  useEffect(() => {
    let live = true;
    const load = () => fetchHistory(id).then((h) => live && setHist(h));
    load();
    const t = setInterval(load, 30000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [id]);

  if (!m) {
    return (
      <div className="page">
        <a className="back" href="#markets">
          ← Markets
        </a>
        {markets.length ? (
          <div className="empty">
            <b>This market isn't listed any more.</b>
            <p>It may have closed and settled.</p>
          </div>
        ) : (
          <div className="mp-skel" />
        )}
      </div>
    );
  }

  const sv = side === "yes" ? m.yesSide : m.noSide;
  const label = side === "yes" ? m.yes : m.no;
  const now = sv.best ? sv.allIn[sv.best] : undefined;
  const settled = m.book?.status === "settled";

  return (
    <div className="page mp">
      <a className="back" href="#markets">
        ← Markets
      </a>
      <div className="mp-grid">
        <section className="mp-main">
          <header className="mp-head">
            <div className="mp-tags">
              <span className={`tag ${m.group}`}>{GROUP_LABEL[m.group] ?? m.group}</span>
              <span className="muted">{settled ? "Settled" : closesIn(m.closesAt)}</span>
            </div>
            <h1>{m.question}</h1>
          </header>

          <div className="card">
            <div className="ch-head">
              <div className="ch-now">
                <span className="muted">{label} · best price now</span>
                <b>{cents(now)}</b>
                <Change hist={hist} side={side} />
                <small className="muted">
                  {pct(now)} implied chance · on {sv.best ? VENUE[sv.best] : "—"}
                </small>
              </div>
              <div className="ch-ctrl">
                <div className="seg" role="group" aria-label="Side">
                  {(["yes", "no"] as const).map((s) => (
                    <a key={s} href={`#m/${encodeURIComponent(m.id)}/${s}`} className={side === s ? "on" : ""}>
                      {s === "yes" ? m.yes : m.no}
                    </a>
                  ))}
                </div>
                <div className="seg small" role="group" aria-label="Range">
                  {RANGES.map(([l, r]) => (
                    <button key={l} className={range === r ? "on" : ""} onClick={() => setRange(r)}>
                      {l}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <Chart hist={hist} side={side} range={range} />
            <div className="legend">
              {(["sharp", "polymarket", "kalshi"] as Venue[]).map((v) => (
                <span key={v} className={sv.best === v ? "best" : ""}>
                  <i style={{ background: COLORS[v] }} />
                  {VENUE[v]}
                  <b>{cents(sv.allIn[v])}</b>
                  {sv.best === v && <em>cheapest</em>}
                </span>
              ))}
            </div>
          </div>

          <div className="mp-cards">
            <div className="card">
              <h3>Price right now, fees in</h3>
              <table className="vt">
                <thead>
                  <tr>
                    <th>Venue</th>
                    <th>{m.yes}</th>
                    <th>{m.no}</th>
                  </tr>
                </thead>
                <tbody>
                  {(["sharp", "polymarket", "kalshi"] as Venue[]).map((v) => (
                    <tr key={v}>
                      <td>
                        <i className="dot" style={{ background: COLORS[v] }} />
                        {VENUE[v]}
                        <small>{v === "sharp" ? "other side, no fee" : v === "polymarket" ? "via Jupiter, 2% fee" : "via DFlow, exchange fee"}</small>
                      </td>
                      <td className={m.yesSide.best === v ? "win" : ""}>{cents(m.yesSide.allIn[v])}</td>
                      <td className={m.noSide.best === v ? "win" : ""}>{cents(m.noSide.allIn[v])}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="card">
              <h3>How it settles</h3>
              <ul className="facts">
                <li>
                  <span>Result from</span>
                  <b>Polymarket, written on Solana by Jupiter</b>
                </li>
                <li>
                  <span>Polymarket market</span>
                  <code>{m.poly.yes}</code>
                </li>
                <li>
                  <span>Kalshi market</span>
                  <code>{m.kalshi.yes}</code>
                </li>
                <li>
                  <span>Matched on SHARP</span>
                  <b>{(m.book?.volume ?? 0).toLocaleString()} shares</b>
                </li>
                {m.book?.resultKey && (
                  <li>
                    <span>Result account</span>
                    <a href={`https://explorer.solana.com/address/${m.book.resultKey}`} target="_blank" rel="noreferrer">
                      <code>{m.book.resultKey.slice(0, 10)}…</code> ↗
                    </a>
                  </li>
                )}
              </ul>
            </div>
          </div>

          <div className="card">
            <h3>Private matches in this market</h3>
            {activity.filter((a) => a.market === m.id).length ? (
              <ul className="feed wide">
                {activity
                  .filter((a) => a.market === m.id)
                  .slice(0, 8)
                  .map((a, i) => (
                    <li key={i}>
                      <b>
                        {a.shares.toLocaleString()} × {a.label}
                      </b>
                      <span>at {cents(a.price)}</span>
                      <small>{ago(a.at)}</small>
                    </li>
                  ))}
              </ul>
            ) : (
              <p className="muted small">No matches here yet. Matches show size and price, never who.</p>
            )}
          </div>
        </section>

        <aside className="mp-side">{settled ? <Settled m={m} /> : <Ticket m={m} side={side} />}</aside>
      </div>
    </div>
  );
}

function Change({ hist, side }: { hist: HistoryPoint[]; side: Side }) {
  const best = (p: HistoryPoint) => {
    const xs = (side === "yes" ? [p[1], p[2], p[3]] : [p[4], p[5], p[6]]).filter((x): x is number => x !== null);
    return xs.length ? Math.min(...xs) : null;
  };
  const day = hist.filter((p) => p[0] > Date.now() / 1000 - 86400);
  const a = day.length ? best(day[0]) : null;
  const b = day.length ? best(day[day.length - 1]) : null;
  if (a === null || b === null || day.length < 2) return null;
  const d = b - a;
  return (
    <span className={`chg ${d > 0 ? "up" : d < 0 ? "down" : ""}`}>
      {d >= 0 ? "▲" : "▼"} {Math.abs(d * 100).toFixed(1)}¢ today
    </span>
  );
}

function Chart({ hist, side, range }: { hist: HistoryPoint[]; side: Side; range: number }) {
  const series = useMemo<Series[]>(() => {
    const from = range === Infinity ? 0 : Date.now() / 1000 - range;
    const h = hist.filter((p) => p[0] >= from);
    const o = side === "yes" ? 1 : 4;
    return [
      { key: "polymarket", label: "Polymarket", color: "var(--poly)", points: h.map((p) => [p[0], p[o + 1]] as [number, number | null]) },
      { key: "kalshi", label: "Kalshi", color: "var(--kalshi)", points: h.map((p) => [p[0], p[o + 2]] as [number, number | null]) },
      { key: "sharp", label: "SHARP", color: "var(--sharp-line)", points: h.map((p) => [p[0], p[o]] as [number, number | null]) },
    ];
  }, [hist, side, range]);
  return <PriceChart series={series} height={280} />;
}

function Settled({ m }: { m: MarketView }) {
  const won = m.book?.outcome === "yes" ? m.yes : m.no;
  return (
    <div className="card ticket">
      <h3>Settled</h3>
      <p className="result">
        Result: <b>{won}</b>
      </p>
      <p className="muted small">Read from Polymarket's result account on Solana. Winning bets were paid automatically; see My bets.</p>
      <a className="ax-btn ghost wide" href="#bets">
        My bets
      </a>
    </div>
  );
}

type Done = { kind: "matched" | "resting" | "routed"; ms: number; shares: number; spent: number; resting: number; price: number; venue?: "polymarket" | "kalshi"; onSharp?: number };
const CHIPS = [5, 10, 25, 100];

function Ticket({ m, side }: { m: MarketView; side: Side }) {
  const wallet = useStore((s) => s.wallet);
  const [stake, setStake] = useState("10");
  const [routes, setRoutes] = useState<RouteQuote[] | null>(null);
  const [qErr, setQErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const label = side === "yes" ? m.yes : m.no;
  const amount = Number(stake);
  const valid = amount >= 1 && amount <= 10_000;
  const balance = (wallet?.balance ?? 0) / 1e6;
  const tooMuch = valid && amount > balance;

  useEffect(() => {
    setDone(null);
    setRoutes(null); // never show a quote for a different stake
    if (!valid) return;
    let live = true;
    setQErr(null);
    const run = () =>
      quote(m.id, side, amount)
        .then((d) => live && setRoutes(d.routes))
        .catch((e) => live && setQErr(e.message));
    const t = setTimeout(run, 250);
    const iv = setInterval(run, 6000);
    return () => {
      live = false;
      clearTimeout(t);
      clearInterval(iv);
    };
  }, [m.id, side, amount, valid]);

  const best = routes?.[0];
  const sharp = routes?.find((r) => r.venue === "sharp");
  const external = routes?.filter((r) => r.venue !== "sharp") ?? [];
  const bestExternal = external[0];
  const maxShares = Math.max(1, ...(routes ?? []).map((r) => r.shares));
  const restPrice = bestExternal ? Math.min(0.999, Math.floor(bestExternal.perShare * 1000) / 1000) : undefined;
  const sideId = side === "yes" ? YES : NO;

  async function matchNow(r: RouteQuote) {
    setBusy(true);
    try {
      const limit = Math.min(999_000, Math.ceil((r.perShare + 0.005) * 1000) * 1000);
      const before = wallet?.balance ?? 0;
      const res = await client.sendEr([client.placeIx(m.id, sideId, limit, r.shares, false)]);
      const after = (await client.fetchWallet())?.balance ?? before;
      await loadWallet();
      setDone({ kind: "matched", ms: res.ms, shares: r.shares, spent: (before - after) / 1e6, resting: 0, price: limit / 1e6 });
      toast(`Matched ${r.shares} shares in ${res.ms} ms, privately`);
    } catch (e: any) {
      toast(/Nothing matched/.test(e.message) ? "The price moved before your bet landed. Nothing was spent; try again." : e.message, "err");
    } finally {
      setBusy(false);
    }
  }

  /** Take an outside venue's price: rest at its all-in price, then the router's desk fills it (devnet stand-in). */
  async function viaVenue(r: RouteQuote) {
    if (r.venue === "sharp") return;
    setBusy(true);
    const t0 = performance.now();
    try {
      const micro = Math.min(ONE - 1000, Math.ceil(r.perShare * 1e5) * 10);
      const shares = Math.floor(r.shares);
      await client.sendEr([client.placeIx(m.id, sideId, micro, shares, true)]);
      const bet = (await client.fetchWallet())?.bets[0];
      const onSharp = bet?.filled ?? 0;
      if (bet && bet.filled < bet.shares) await routeToVenue(m.id, side, r.venue, bet.orderId);
      await loadWallet();
      const after = (await client.fetchWallet())?.bets[0];
      setDone({ kind: "routed", ms: Math.round(performance.now() - t0), shares, spent: (after?.cost ?? shares * micro) / 1e6, resting: 0, price: micro / 1e6, venue: r.venue, onSharp });
      toast(`Filled ${shares} shares at ${VENUE[r.venue]}'s price`);
    } catch (e: any) {
      toast(`${e.message}. Anything unfilled is waiting in My bets.`, "err");
      loadWallet();
    } finally {
      setBusy(false);
    }
  }

  async function rest(price: number) {
    setBusy(true);
    try {
      const micro = Math.round(price * 1000) * 1000;
      const shares = Math.floor(amount / price);
      const res = await client.sendEr([client.placeIx(m.id, sideId, micro, shares, true)]);
      await loadWallet();
      const bet = (await client.fetchWallet())?.bets[0];
      const filled = bet?.filled ?? 0;
      setDone({ kind: filled === shares ? "matched" : "resting", ms: res.ms, shares, spent: (bet?.cost ?? 0) / 1e6, resting: shares - filled, price });
      toast(filled ? `${filled} shares matched, ${shares - filled} waiting` : "Order is waiting privately inside SHARP");
    } catch (e: any) {
      toast(e.message, "err");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card ticket">
      <div className="tk-sides" role="radiogroup" aria-label="Pick a side">
        {(["yes", "no"] as const).map((s) => {
          const v = s === "yes" ? m.yesSide : m.noSide;
          const p = v.best ? v.allIn[v.best] : undefined;
          return (
            <a key={s} role="radio" aria-checked={side === s} href={`#m/${encodeURIComponent(m.id)}/${s}`} className={`${s} ${side === s ? "on" : ""}`}>
              <span>{s === "yes" ? m.yes : m.no}</span>
              <b>{cents(p)}</b>
            </a>
          );
        })}
      </div>

      <label className="tk-stake">
        <span>
          You pay
          <em>{wallet ? `${usd(wallet.balance)} available` : ""}</em>
        </span>
        <div className="tk-input">
          <i>$</i>
          <input inputMode="decimal" value={stake} onChange={(e) => setStake(e.target.value.replace(/[^0-9.]/g, ""))} aria-invalid={!valid || tooMuch} />
        </div>
      </label>
      <div className="tk-chips">
        {CHIPS.map((c) => (
          <button key={c} className={amount === c ? "on" : ""} onClick={() => setStake(String(c))}>
            ${c}
          </button>
        ))}
        <button onClick={() => setStake(String(Math.floor(balance)))} disabled={!balance}>
          Max
        </button>
      </div>
      {!valid && <p className="warn">Enter between $1 and $10,000.</p>}
      {tooMuch && <p className="warn">That's more than your balance.</p>}

      <h4 className="tk-h">Where you get the most shares</h4>
      {qErr ? (
        <p className="warn">Couldn't price this bet: {qErr}</p>
      ) : !routes ? (
        <div className="routes">{valid && [0, 1, 2].map((i) => <div key={i} className="route skel" />)}</div>
      ) : !routes.length ? (
        <p className="warn">No venue has a price for this side right now.</p>
      ) : (
        <div className="routes">
          {routes.map((r, i) => (
            <div key={r.venue} className={`route ${r.venue} ${i === 0 ? "best" : ""}`}>
              <div className="route-top">
                <b>{VENUE[r.venue]}</b>
                <span>
                  <b>{Math.floor(r.shares).toLocaleString()}</b> shares
                </span>
              </div>
              <div className="route-bar">
                <i style={{ width: `${(r.shares / maxShares) * 100}%` }} />
              </div>
              <div className="route-bot">
                <span>{cents(r.perShare)} each</span>
                <span>{r.fee > 0 ? `${usd(r.fee * 1e6)} fees` : "no fee"}</span>
              </div>
              {i === 0 && <em>Best</em>}
            </div>
          ))}
        </div>
      )}

      {done ? (
        <div className={`tk-done ${done.kind}`}>
          <b>
            {done.kind === "resting"
              ? `Waiting for a match · ${done.resting.toLocaleString()} shares at ${cents(done.price)}`
              : done.kind === "routed"
                ? `Filled · ${done.shares.toLocaleString()} shares for $${done.spent.toFixed(2)}`
                : `Matched in ${done.ms} ms · ${done.shares.toLocaleString()} shares`}
          </b>
          <p>
            {done.kind === "resting"
              ? "Your order sits privately in SHARP's book. Cancel any time in My bets."
              : done.kind === "routed"
                ? `${done.onSharp ? `${done.onSharp} matched on SHARP first, the rest ` : ""}at ${VENUE[done.venue!]}'s live price. Devnet demo: SHARP's desk takes the other side; on mainnet it's a ${done.venue === "polymarket" ? "Jupiter" : "DFlow"} order.`
                : `Inside MagicBlock's private rollup, no fee. If ${label} wins you get ${usd(done.shares * 1e6)}.`}
          </p>
          <div className="tk-links">
            <a href="#bets">See it in My bets →</a>
            <a href={`https://explorer.solana.com/address/${me}?cluster=devnet`} target="_blank" rel="noreferrer">
              Explorer shows no bets ↗
            </a>
          </div>
          <button className="ax-btn ghost wide" onClick={() => setDone(null)}>
            Place another bet
          </button>
        </div>
      ) : best && valid ? (
        <>
          <dl className="tk-sum">
            <div>
              <dt>Shares</dt>
              <dd>{Math.floor(best.shares).toLocaleString()}</dd>
            </div>
            <div>
              <dt>If {label} wins</dt>
              <dd className="pos">{usd(Math.floor(best.shares) * 1e6)}</dd>
            </div>
            <div>
              <dt>Profit</dt>
              <dd className={Math.floor(best.shares) >= amount ? "pos" : "neg"}>
                {Math.floor(best.shares) >= amount ? "+" : "−"}
                {usd(Math.abs(Math.floor(best.shares) - amount) * 1e6)}
              </dd>
            </div>
          </dl>
          {best.venue === "sharp" ? (
            <button className="ax-btn lime big wide" disabled={busy || tooMuch} onClick={() => matchNow(best)}>
              {busy ? "Matching inside the enclave…" : `Buy ${label} · $${amount}`}
            </button>
          ) : (
            <>
              <button className="ax-btn lime big wide" disabled={busy || tooMuch} onClick={() => viaVenue(best)}>
                {busy ? `Filling at ${VENUE[best.venue]}'s price…` : `Buy on ${VENUE[best.venue]} · $${amount}`}
              </button>
              {restPrice && (
                <button className="ax-btn ghost wide" disabled={busy || tooMuch} onClick={() => rest(restPrice)}>
                  Or wait for a SHARP match at {cents(restPrice)}, no fee
                </button>
              )}
            </>
          )}
          <p className="tk-fine">{best.venue === "sharp" ? "Matched privately in MagicBlock's rollup. No wallet popup." : `${VENUE[best.venue]} is cheaper for this bet, so SHARP sends it there.`}</p>
        </>
      ) : null}
    </div>
  );
}
