/** Owns the uPlot wrapper: mounts a chart, resizes with its container, syncs cursors by key,
 * and draws an optional vertical playhead line. */
import { useEffect, useRef } from "preact/hooks";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import { T } from "./tokens";

export interface ChartProps {
  data: uPlot.AlignedData;
  series: uPlot.Series[];
  height: number;
  yFormat?: (v: number) => string;
  log?: boolean;
  xMin?: number | null;
  playhead?: number | null; // x value (epoch seconds)
  syncKey?: string;
  label: string;
  edgeLabels?: (v: number) => string; // Koyfin-style value tags at each series' last point
}

export function Chart(p: ChartProps) {
  const host = useRef<HTMLDivElement>(null);
  const plot = useRef<uPlot | null>(null);
  const playhead = useRef<number | null>(null);
  playhead.current = p.playhead ?? null;

  useEffect(() => {
    const el = host.current!;
    const axis = { stroke: T.muted, grid: { stroke: T.line, width: 1 }, ticks: { stroke: T.line, width: 1 }, font: "11px \"JetBrains Mono\", ui-monospace, Menlo, monospace" };
    const opts: uPlot.Options = {
      width: el.clientWidth,
      height: p.height,
      legend: { show: false },
      cursor: { sync: p.syncKey ? { key: p.syncKey } : undefined, points: { size: 6 } },
      scales: { x: { time: true }, y: p.log ? { distr: 3 } : {} },
      padding: p.edgeLabels ? [8, 96, 0, 0] : undefined,
      axes: [axis, { ...axis, size: 64, values: (_u, vals) => vals.map((v) => (p.yFormat ? p.yFormat(v) : String(v))) }],
      series: [{}, ...p.series],
      hooks: {
        draw: [
          (u) => {
            if (!p.edgeLabels) return;
            const ctx = u.ctx;
            const tags: { y: number; text: string; color: string }[] = [];
            u.series.forEach((s, i) => {
              if (i === 0 || !s.show) return;
              const ys = u.data[i] as (number | null)[];
              let k = ys.length - 1;
              while (k >= 0 && (ys[k] == null || Number.isNaN(ys[k]))) k--;
              if (k < 0) return;
              // uPlot normalises stroke into a function; use the colour we were given.
              tags.push({ y: u.valToPos(ys[k]!, "y", true), text: p.edgeLabels!(ys[k]!), color: String(p.series[i - 1].stroke) });
            });
            tags.sort((a, b) => a.y - b.y);
            const h = 16 * devicePixelRatio;
            for (let i = 1; i < tags.length; i++) tags[i].y = Math.max(tags[i].y, tags[i - 1].y + h); // no overlap
            const bottom = u.bbox.top + u.bbox.height - h / 2; // keep the stack inside the plot
            for (let i = tags.length - 1; i >= 0; i--) {
              const limit = i === tags.length - 1 ? bottom : tags[i + 1].y - h;
              tags[i].y = Math.min(tags[i].y, limit);
            }
            ctx.save();
            ctx.font = `${11 * devicePixelRatio}px "JetBrains Mono", ui-monospace, monospace`;
            ctx.textBaseline = "middle";
            ctx.textAlign = "left";
            const x = u.bbox.left + u.bbox.width + 4 * devicePixelRatio;
            for (const t of tags) {
              const w = ctx.measureText(t.text).width + 8 * devicePixelRatio;
              ctx.fillStyle = t.color;
              ctx.fillRect(x, t.y - h / 2 + 1, w, h - 2);
              ctx.fillStyle = T.bg;
              ctx.fillText(t.text, x + 4 * devicePixelRatio, t.y);
            }
            ctx.restore();
          },
          (u) => {
            const x = playhead.current;
            if (x == null) return;
            const px = u.valToPos(x, "x", true);
            const ctx = u.ctx;
            ctx.save();
            ctx.strokeStyle = T.strat;
            ctx.setLineDash([4, 3]);
            ctx.beginPath();
            ctx.moveTo(px, u.bbox.top);
            ctx.lineTo(px, u.bbox.top + u.bbox.height);
            ctx.stroke();
            ctx.restore();
          },
        ],
      },
    };
    plot.current = new uPlot(opts, p.data, el);
    // Canvas text can't wait for web fonts; redraw axes once they're loaded.
    document.fonts?.ready.then(() => plot.current?.redraw(false, true));
    const ro = new ResizeObserver(() => plot.current?.setSize({ width: el.clientWidth, height: p.height }));
    ro.observe(el);
    return () => {
      ro.disconnect();
      plot.current?.destroy();
      plot.current = null;
    };
  }, [p.data, p.series, p.log, p.height]);

  useEffect(() => {
    const u = plot.current;
    if (!u) return;
    const xs = p.data[0] as number[];
    if (!xs.length) return;
    u.setScale("x", { min: p.xMin ?? xs[0], max: xs[xs.length - 1] });
  }, [p.xMin, p.data]);

  useEffect(() => plot.current?.redraw(false), [p.playhead]);

  return <div ref={host} role="img" aria-label={p.label} />;
}
