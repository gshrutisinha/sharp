import { useEffect, useMemo, useState } from "react";
import type { Bet } from "@shared/chain";
import { client, useStore, marketForBook, usd, cents, toast, loadWallet, fetchRouted, VENUE, type Routed, type Side } from "./store";

const STATUS: Record<string, [string, string]> = {
  open: ["Waiting", "wait"],
  filled: ["Matched", "ok"],
  won: ["Won", "won"],
  lost: ["Lost", "lost"],
  cancelled: ["Cancelled", "mute"],
  refunded: ["Refunded", "mute"],
};

export function MyBets() {
  const wallet = useStore((s) => s.wallet);
  const markets = useStore((s) => s.markets);
  const bets = wallet?.bets ?? [];
  const [tab, setTab] = useState<"live" | "done">("live");
  const [routed, setRouted] = useState<Routed[]>([]);
  useEffect(() => {
    fetchRouted().then(setRouted).catch(() => {});
  }, [bets.length, wallet?.balance]);

  const live = bets.filter((b) => b.status === "open" || b.status === "filled");
  const done = bets.filter((b) => !(b.status === "open" || b.status === "filled"));
  const inPlay = live.reduce((n, b) => n + b.cost + (b.shares - b.filled) * b.price, 0);
  const toWin = live.reduce((n, b) => n + b.filled * 1e6, 0);
  const won = done.reduce((n, b) => n + b.payout, 0);
  const settledCost = done.filter((b) => b.status === "won" || b.status === "lost").reduce((n, b) => n + b.cost, 0);
  const net = done.filter((b) => b.status === "won" || b.status === "lost").reduce((n, b) => n + b.payout - b.cost, 0);
  const rows = tab === "live" ? live : done;
  const via = (b: Bet) => {
    const m = marketForBook(b.book, markets);
    return routed.find((r) => m && r.market === m.id && r.orderId === b.orderId);
  };

  return (
    <div className="page mb">
      <div className="page-head">
        <div>
          <h1>My bets</h1>
          <p className="sub">Read straight from your private wallet inside MagicBlock's enclave. Only your key can see this page's data.</p>
        </div>
        <a className="ax-btn lime" href="#markets">
          Place a bet
        </a>
      </div>

      <div className="kpis">
        <div className="kpi">
          <span>In play</span>
          <b>{usd(inPlay)}</b>
          <small>
            {live.length} live bet{live.length === 1 ? "" : "s"}
          </small>
        </div>
        <div className="kpi">
          <span>Pays if all win</span>
          <b>{usd(toWin)}</b>
          <small>$1 per matched share</small>
        </div>
        <div className="kpi">
          <span>Paid out</span>
          <b className="pos">{usd(won)}</b>
          <small>from settled markets</small>
        </div>
        <div className="kpi">
          <span>Net result</span>
          <b className={net > 0 ? "pos" : net < 0 ? "neg" : ""}>
            {net > 0 ? "+" : net < 0 ? "−" : ""}
            {usd(Math.abs(net))}
          </b>
          <small>{settledCost ? `${((net / settledCost) * 100).toFixed(0)}% on ${usd(settledCost)} settled` : "nothing settled yet"}</small>
        </div>
      </div>

      {done.some((b) => b.status === "won" || b.status === "lost") && <ResultsChart bets={done} />}

      <div className="card table-card">
        <div className="tc-head">
          <div className="seg" role="tablist">
            <button role="tab" aria-selected={tab === "live"} className={tab === "live" ? "on" : ""} onClick={() => setTab("live")}>
              Live <em>{live.length}</em>
            </button>
            <button role="tab" aria-selected={tab === "done"} className={tab === "done" ? "on" : ""} onClick={() => setTab("done")}>
              Finished <em>{done.length}</em>
            </button>
          </div>
        </div>
        {!rows.length ? (
          <div className="empty">
            <b>{tab === "live" ? "No live bets." : "Nothing finished yet."}</b>
            <p>{tab === "live" ? "Pick a market and SHARP finds the cheapest way in." : "Bets land here when their market settles."}</p>
            {tab === "live" && (
              <a className="ax-btn lime" href="#markets">
                Browse markets
              </a>
            )}
          </div>
        ) : (
          <div className="bt" role="table">
            <div className="bt-row head" role="row">
              <span>Market</span>
              <span>Shares</span>
              <span className="hide-s">Cost</span>
              <span>Status</span>
              <span>{tab === "live" ? "Pays" : "Result"}</span>
              <span />
            </div>
            {rows.map((b) => (
              <Row key={`${b.slot}-${b.ts}`} b={b} via={via(b)} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function ResultsChart({ bets }: { bets: Bet[] }) {
  const pts = useMemo(() => {
    const s = bets.filter((b) => b.status === "won" || b.status === "lost").sort((a, b) => a.ts - b.ts);
    let acc = 0;
    return s.map((b) => (acc += (b.payout - b.cost) / 1e6));
  }, [bets]);
  const W = 640;
  const H = 120;
  const lo = Math.min(0, ...pts);
  const hi = Math.max(0, ...pts);
  const span = hi - lo || 1;
  const bw = W / Math.max(pts.length, 1);
  const Y = (v: number) => 10 + (1 - (v - lo) / span) * (H - 20);
  return (
    <div className="card">
      <h3>Running result</h3>
      <svg className="bars" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Running profit across settled bets">
        <line x1="0" x2={W} y1={Y(0)} y2={Y(0)} className="ch-grid" />
        {pts.map((v, i) => (
          <rect key={i} x={i * bw + bw * 0.15} width={bw * 0.7} y={Math.min(Y(v), Y(0))} height={Math.max(2, Math.abs(Y(v) - Y(0)))} rx="3" className={v >= 0 ? "pos" : "neg"} />
        ))}
      </svg>
    </div>
  );
}

function Row({ b, via }: { b: Bet; via?: Routed }) {
  const markets = useStore((s) => s.markets);
  const m = marketForBook(b.book, markets);
  const [busy, setBusy] = useState(false);
  const side: Side = b.side === 1 ? "yes" : "no";
  const label = m ? (side === "yes" ? m.yes : m.no) : side.toUpperCase();
  const [text, cls] = STATUS[b.status] ?? [b.status, "mute"];
  const avg = b.filled ? b.cost / b.filled / 1e6 : b.price / 1e6;
  const waiting = b.shares - b.filled;
  const href = m ? `#m/${encodeURIComponent(m.id)}/${side}` : "#markets";
  return (
    <div className="bt-row" role="row">
      <a className="bt-q" href={href}>
        <span className={`pill ${side}`}>{label}</span>
        <b>{m?.question ?? "Market"}</b>
        <small>
          {via ? `${via.shares < b.filled ? `${b.filled - via.shares} on SHARP + ${via.shares} ` : ""}via ${VENUE[via.venue]}` : "matched inside SHARP"} · {new Date(b.ts * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
        </small>
      </a>
      <span className="mono">
        {b.filled.toLocaleString()}
        <small>at {cents(avg)}</small>
        {waiting > 0 && b.status === "open" && <small className="wait">+{waiting.toLocaleString()} waiting</small>}
      </span>
      <span className="mono hide-s">{usd(b.cost + (b.status === "open" ? waiting * b.price : 0))}</span>
      <span>
        <i className={`st ${cls}`}>{b.status === "open" && b.filled > 0 ? "Part matched" : text}</i>
      </span>
      <span className={`mono ${b.status === "won" ? "pos" : b.status === "lost" ? "neg" : ""}`}>
        {b.status === "won" ? `+${usd(b.payout)}` : b.status === "lost" ? `−${usd(b.cost)}` : b.status === "refunded" || b.status === "cancelled" ? usd(b.payout) : usd(b.filled * 1e6)}
      </span>
      <span className="bt-act">
        {b.status === "open" && m && (
          <button
            className="ax-btn ghost sm"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await client.sendEr([client.cancelIx(m.id, b.orderId)]);
                await loadWallet();
                toast("Cancelled. The money is back in your balance.");
              } catch (e: any) {
                toast(e.message, "err");
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "…" : "Cancel"}
          </button>
        )}
        {(b.status === "filled" || b.status === "open") && m?.book?.status === "open" && (
          <a className="ax-btn ghost sm" href={href}>
            Add
          </a>
        )}
      </span>
    </div>
  );
}
