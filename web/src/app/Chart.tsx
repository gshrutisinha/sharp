// Small SVG charts: a multi-line price chart with a hover readout, and sparklines.
import { useEffect, useMemo, useRef, useState } from "react";

export type Series = { key: string; label: string; color: string; points: [number, number | null][]; dashed?: boolean };

const fmt = (p: number) => `$${p.toFixed(3)}`;
const timeLabel = (t: number, span: number) => {
  const d = new Date(t * 1000);
  return span > 2 * 86400 ? d.toLocaleDateString("en-US", { month: "short", day: "numeric" }) : d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
};

export function PriceChart({ series, height = 260 }: { series: Series[]; height?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [W, setW] = useState(720);
  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  const H = height;
  const pad = { l: 8, r: 64, t: 16, b: 28 };

  const { x0, x1, y0, y1, ticks } = useMemo(() => {
    const ts = series.flatMap((s) => s.points.map((p) => p[0]));
    const vs = series.flatMap((s) => s.points.map((p) => p[1]).filter((v): v is number => v !== null));
    const x0 = Math.min(...ts);
    const x1 = Math.max(...ts);
    let lo = Math.min(...vs);
    let hi = Math.max(...vs);
    const m = Math.max((hi - lo) * 0.15, 0.004);
    lo = Math.max(0, lo - m);
    hi = Math.min(1, hi + m);
    const step = (hi - lo) / 4;
    return { x0, x1: x1 === x0 ? x0 + 1 : x1, y0: lo, y1: hi, ticks: [0, 1, 2, 3, 4].map((i) => lo + step * i) };
  }, [series]);

  const X = (t: number) => pad.l + ((t - x0) / (x1 - x0)) * (W - pad.l - pad.r);
  const Y = (v: number) => pad.t + (1 - (v - y0) / (y1 - y0)) * (H - pad.t - pad.b);
  const path = (pts: [number, number | null][]) => {
    let d = "";
    let pen = false;
    // venues report at different moments: join the dots across gaps
    for (const [t, v] of pts) {
      if (v === null) continue;
      d += `${pen ? "L" : "M"}${X(t).toFixed(1)},${Y(v).toFixed(1)}`;
      pen = true;
    }
    return d;
  };
  const allT = useMemo(() => Array.from(new Set(series.flatMap((s) => s.points.map((p) => p[0])))).sort((a, b) => a - b), [series]);
  const hovT = hover !== null ? allT[hover] : null;
  const valueAt = (s: Series, t: number) => s.points.find((p) => p[0] === t)?.[1] ?? null;

  if (!allT.length)
    return (
      <div className="chart" ref={box}>
        <div className="ch-empty" style={{ height: H }}>
          Collecting prices. The chart fills in as SHARP records each refresh.
        </div>
      </div>
    );

  const onMove = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * W;
    const t = x0 + ((x - pad.l) / (W - pad.l - pad.r)) * (x1 - x0);
    let best = 0;
    for (let i = 0; i < allT.length; i++) if (Math.abs(allT[i] - t) < Math.abs(allT[best] - t)) best = i;
    setHover(best);
  };

  const last = (s: Series) => [...s.points].reverse().find((p) => p[1] !== null);

  return (
    <div className="chart" ref={box} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Price history by venue">
        {ticks.map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={W - pad.r} y1={Y(v)} y2={Y(v)} className="ch-grid" />
            <text x={W - pad.r + 8} y={Y(v) + 4} className="ch-axis">
              {fmt(v)}
            </text>
          </g>
        ))}
        {[0, 0.5, 1].map((f) => {
          const t = x0 + (x1 - x0) * f;
          return (
            <text key={f} x={X(t)} y={H - 8} className="ch-axis" textAnchor={f === 0 ? "start" : f === 1 ? "end" : "middle"}>
              {timeLabel(t, x1 - x0)}
            </text>
          );
        })}
        {series.map((s) => (
          <path key={s.key} d={path(s.points)} fill="none" stroke={s.color} strokeWidth={s.key === "sharp" ? 2.6 : 1.8} strokeDasharray={s.dashed ? "5 5" : undefined} strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {series.map((s) => {
          const p = last(s);
          return p ? <circle key={s.key} cx={X(p[0])} cy={Y(p[1]!)} r={4} fill={s.color} className="ch-dot" /> : null;
        })}
        {hovT !== null && (
          <g>
            <line x1={X(hovT)} x2={X(hovT)} y1={pad.t} y2={H - pad.b} className="ch-cross" />
            {series.map((s) => {
              const v = valueAt(s, hovT);
              return v === null ? null : <circle key={s.key} cx={X(hovT)} cy={Y(v)} r={4.5} fill="var(--card)" stroke={s.color} strokeWidth={2.5} />;
            })}
          </g>
        )}
      </svg>
      {hovT !== null && (
        <div className="ch-tip" style={{ left: `${(X(hovT) / W) * 100}%` }}>
          <b>{new Date(hovT * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</b>
          {series.map((s) => {
            const v = valueAt(s, hovT);
            return (
              <span key={s.key}>
                <i style={{ background: s.color }} />
                {s.label}
                <em>{v === null ? "—" : fmt(v)}</em>
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function Spark({ values, w = 96, h = 30 }: { values: (number | null)[]; w?: number; h?: number }) {
  const vs = values.filter((v): v is number => v !== null);
  if (vs.length < 2) return <span className="spark-empty" style={{ width: w, height: h }} />;
  const lo = Math.min(...vs);
  const hi = Math.max(...vs);
  const span = hi - lo || 0.001;
  const pts = values
    .map((v, i) => (v === null ? null : `${((i / (values.length - 1)) * w).toFixed(1)},${(h - 3 - ((v - lo) / span) * (h - 6)).toFixed(1)}`))
    .filter(Boolean)
    .join(" ");
  const up = vs[vs.length - 1] >= vs[0];
  return (
    <svg className={`spark ${up ? "up" : "down"}`} width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <polyline points={pts} fill="none" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
