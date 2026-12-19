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
