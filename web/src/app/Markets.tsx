import { useMemo, useState } from "react";
import { useStore, cents, pct, sideName, VENUE, GROUP_LABEL, type MarketView, type SideView } from "./store";
import { Spark } from "./Chart";

const GROUPS = ["All", "NBA", "NFL", "NHL", "2028", "Fed"] as const;

export function closesIn(ts: number) {
  const s = ts - Date.now() / 1000;
  if (s <= 0) return "Closed";
  if (s < 3600) return `${Math.ceil(s / 60)} min left`;
  if (s < 86400) return `${Math.round(s / 3600)} h left`;
  if (s < 86400 * 60) return `${Math.round(s / 86400)} days left`;
  return `Ends ${new Date(ts * 1000).toLocaleDateString("en-US", { month: "short", year: "numeric" })}`;
}

/** how much cheaper the best route is than the next venue, for one side */
export function saving(s: SideView) {
  const vals = (Object.entries(s.allIn) as [string, number | undefined][]).filter(([, v]) => v !== undefined) as [string, number][];
  if (vals.length < 2) return 0;
  vals.sort((a, b) => a[1] - b[1]);
  return 1 - vals[0][1] / vals[1][1];
}

export function Markets() {
  const markets = useStore((s) => s.markets);
  const err = useStore((s) => s.marketsError);
  const at = useStore((s) => s.marketsAt);
  const activity = useStore((s) => s.activity);
  const [group, setGroup] = useState<string>("All");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<"soon" | "saving">("soon");

  const open = useMemo(() => markets.filter((m) => m.book?.status !== "settled" && m.closesAt > Date.now() / 1000), [markets]);
  const list = useMemo(() => {
    const base = (group === "All" ? open : open.filter((m) => m.group === group)).filter((m) => !q || m.question.toLowerCase().includes(q.toLowerCase()));
    return [...base].sort((a, b) => (sort === "saving" ? Math.max(saving(b.yesSide), saving(b.noSide)) - Math.max(saving(a.yesSide), saving(a.noSide)) : a.closesAt - b.closesAt));
  }, [open, group, q, sort]);
  const counts = useMemo(() => {
    const c: Record<string, number> = { All: open.length };
    for (const m of open) c[m.group] = (c[m.group] ?? 0) + 1;
    return c;
  }, [open]);

  const sides = open.length * 2;
  const sharpWins = open.reduce((n, m) => n + Number(m.yesSide.best === "sharp") + Number(m.noSide.best === "sharp"), 0);
  const avgSave = open.length ? open.reduce((n, m) => n + saving(m.yesSide) + saving(m.noSide), 0) / sides : 0;
  const matched = open.reduce((n, m) => n + (m.book?.volume ?? 0), 0);

  return (
    <div className="page mk">
      <div className="page-head">
        <div>
          <h1>Markets</h1>
          <p className="sub">Questions that trade on both Polymarket and Kalshi. Every price is the full cost of one share, fees included.</p>
        </div>
        <p className="updated">
          <i className={at ? "on" : ""} />
          {at ? `Prices updated ${Math.max(0, Math.round((Date.now() - at) / 1000))} s ago` : "Waiting for prices"}
        </p>
      </div>

      <div className="kpis">
        <Kpi label="Open markets" value={open.length ? String(open.length) : "—"} note="sports, politics, the Fed" />
        <Kpi label="Cheapest on SHARP" value={sides ? `${sharpWins}/${sides}` : "—"} note="sides right now" bar={sides ? sharpWins / sides : 0} />
        <Kpi label="Average saving" value={sides ? `${(avgSave * 100).toFixed(1)}%` : "—"} note="vs the next-best venue" />
        <Kpi label="Matched privately" value={matched ? matched.toLocaleString() : "0"} note="shares, all markets" />
      </div>

      <div className="mk-layout">
        <aside className="mk-side">
          <div className="side-block">
            <h4>Categories</h4>
            <div className="cats" role="tablist" aria-label="Filter markets">
              {GROUPS.map((g) => (
                <button key={g} role="tab" aria-selected={group === g} className={group === g ? "on" : ""} onClick={() => setGroup(g)}>
                  <span>{g === "All" ? "All markets" : GROUP_LABEL[g]}</span>
                  <em>{counts[g] ?? 0}</em>
                </button>
              ))}
            </div>
          </div>
          <div className="side-block">
            <h4>
              <i className="live-dot" /> Private matches
            </h4>
            {activity.length ? (
              <ul className="feed">
                {activity.slice(0, 7).map((a, i) => (
                  <li key={i}>
                    <a href={`#m/${encodeURIComponent(a.market)}`}>
                      <b>
                        {a.shares.toLocaleString()} × {a.label ?? a.side.toUpperCase()}
                      </b>
                      <span>at {cents(a.price)}</span>
                      <small>{ago(a.at)}</small>
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted small">No matches yet. Yours will show here without your name.</p>
            )}
          </div>
        </aside>

        <section className="mk-main">
          <div className="mk-tools">
            <label className="search">
              <span className="sr">Search markets</span>
              <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="2" />
                <path d="M20 20l-4-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
              <input type="search" placeholder="Search teams or people" value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
            <div className="seg" role="group" aria-label="Sort">
              <button className={sort === "soon" ? "on" : ""} onClick={() => setSort("soon")}>
                Ending soon
              </button>
              <button className={sort === "saving" ? "on" : ""} onClick={() => setSort("saving")}>
                Biggest saving
              </button>
            </div>
          </div>

          <div className="mk-table" role="table" aria-label="Markets">
            <div className="mk-row head" role="row">
              <span role="columnheader">Market</span>
              <span role="columnheader" className="hide-s">
                Trend
              </span>
              <span role="columnheader">Buy</span>
              <span role="columnheader" />
            </div>
            {err && !markets.length ? (
              <div className="empty">
                <b>Can't reach the SHARP router.</b>
                <p>{err}. This page retries on its own.</p>
              </div>
            ) : !markets.length ? (
              Array.from({ length: 8 }, (_, i) => <div key={i} className="mk-row skel" />)
            ) : !list.length ? (
              <div className="empty">
                <b>{q ? `Nothing matches "${q}".` : "No open markets here right now."}</b>
                <p>{q ? "Try a team or a last name." : "Pick another category."}</p>
                {q && (
                  <button className="ax-btn ghost" onClick={() => setQ("")}>
                    Clear search
                  </button>
                )}
              </div>
            ) : (
              list.map((m) => <Row key={m.id} m={m} />)
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

function Kpi({ label, value, note, bar }: { label: string; value: string; note: string; bar?: number }) {
  return (
    <div className="kpi">
      <span>{label}</span>
      <b>{value}</b>
      {bar !== undefined ? (
        <div className="kpi-bar">
          <i style={{ width: `${bar * 100}%` }} />
        </div>
      ) : null}
      <small>{note}</small>
    </div>
  );
}

function Row({ m }: { m: MarketView }) {
  const href = `#m/${encodeURIComponent(m.id)}`;
  const best = Math.max(saving(m.yesSide), saving(m.noSide));
  const yesP = m.yesSide.best ? m.yesSide.allIn[m.yesSide.best] : undefined;
  return (
    <div className="mk-row" role="row">
      <a className="mk-q" href={href} role="cell">
        <span className={`tag ${m.group}`}>{GROUP_LABEL[m.group] ?? m.group}</span>
        <b>{m.question}</b>
        <small>
          {closesIn(m.closesAt)} · {m.yes} {pct(yesP)} chance
        </small>
      </a>
      <span className="mk-trend hide-s" role="cell">
        <Spark values={m.spark ?? []} />
      </span>
      <span className="mk-buy" role="cell">
        <SideBtn href={`${href}/yes`} label={sideName(m, m.yes)} s={m.yesSide} />
        <SideBtn href={`${href}/no`} label={sideName(m, m.no)} s={m.noSide} />
      </span>
      <span className="mk-save" role="cell">
        {best > 0.004 ? <em>save {(best * 100).toFixed(best < 0.1 ? 1 : 0)}%</em> : null}
      </span>
    </div>
  );
}

function SideBtn({ href, label, s }: { href: string; label: string; s: SideView }) {
  const p = s.best ? s.allIn[s.best] : undefined;
  return (
    <a href={href} className={`sbtn ${s.best ?? "none"}`} aria-label={`Buy ${label} for ${cents(p)} on ${s.best ? VENUE[s.best] : "no venue"}`}>
      <span className="sbtn-l">{label}</span>
      <b>{cents(p)}</b>
      <small>{s.best ? `on ${VENUE[s.best]}` : "no price"}</small>
    </a>
  );
}

export function ago(at: number) {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  return `${Math.round(s / 3600)}h ago`;
}
