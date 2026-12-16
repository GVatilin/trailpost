import React, { useLayoutEffect, useRef, useState } from "react";

export const clock = (minute) =>
  `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
export const number = (value) =>
  value == null
    ? "—"
    : new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 }).format(
        value,
      );

export function FlowChart({ rows, capacity }) {
  const [hover, setHover] = useState(null);
  const frame = useRef(null);
  const [width, setWidth] = useState(720);
  const hasData = rows.length >= 2;
  useLayoutEffect(() => {
    if (!hasData) return;
    const element = frame.current;
    const resize = () => setWidth(Math.max(240, element.clientWidth));
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasData]);
  if (!hasData)
    return (
      <div className="empty graph-empty">Ожидаем первые два прогноза…</div>
    );
  const W = width,
    H = 220,
    left = 34,
    right = 35,
    top = 17,
    bottom = 32;
  const maxY = Math.max(
    20,
    Math.ceil(
      Math.max(
        capacity,
        ...rows.map((r) => r.capacity),
        ...rows.map((r) => Math.max(r.estimate, r.actual ?? 0)),
      ) / 5,
    ) * 5,
  );
  const x = (i) => left + (i * (W - left - right)) / (rows.length - 1);
  const y = (v) => H - bottom - (v * (H - bottom - top)) / maxY;
  const path = (items, field) =>
    items.map((r, i) => `${i ? "L" : "M"} ${x(i)} ${y(r[field])}`).join(" ");
  const line = path(rows, "estimate");
  const observed = rows.filter((r) => r.actual != null);
  const ticks = [
    ...new Set([
      0,
      ...rows
        .map((r, i) =>
          r.minute % (rows.length > 50 ? 120 : 30) === 0 ? i : -1,
        )
        .filter((i) => i > 1 && i < rows.length - 3),
      rows.length - 1,
    ]),
  ];
  const active = hover == null ? null : rows[Math.min(hover, rows.length - 1)];
  return (
    <div ref={frame} className="chart-frame">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        role="img"
        aria-label="Прогноз и фактическое количество участников по времени забега"
        onPointerLeave={() => setHover(null)}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          setHover(
            Math.max(
              0,
              Math.min(
                rows.length - 1,
                Math.round(
                  ((((e.clientX - box.left) * W) / box.width - left) /
                    (W - left - right)) *
                    (rows.length - 1),
                ),
              ),
            ),
          );
        }}
      >
        <defs>
          <linearGradient id="area" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#e49a42" stopOpacity=".25" />
            <stop offset="100%" stopColor="#e49a42" stopOpacity=".01" />
          </linearGradient>
        </defs>
        {[0, 1, 2, 3, 4].map((i) => (
          <g key={i}>
            <line
              x1={left}
              x2={W - right}
              y1={y((i * maxY) / 4)}
              y2={y((i * maxY) / 4)}
              stroke="#e4e6df"
              strokeDasharray="3 4"
            />
            <text x={left - 9} y={y((i * maxY) / 4) + 4} textAnchor="end">
              {number((i * maxY) / 4)}
            </text>
          </g>
        ))}
        <path
          d={`${line} L ${x(rows.length - 1)} ${y(0)} L ${x(0)} ${y(0)} Z`}
          fill="url(#area)"
        />
        <path
          d={path(rows, "capacity")}
          fill="none"
          stroke="#9b9e91"
          strokeDasharray="6 5"
        />
        <path d={line} className="forecast-line" />
        <path d={path(observed, "actual")} className="fact-line" />
        {ticks.map((i) => (
          <text key={i} x={x(i)} y={H - 9} textAnchor="middle">
            {clock(rows[i].minute)}
          </text>
        ))}
        {active && (
          <g>
            <line
              x1={x(Math.min(hover, rows.length - 1))}
              x2={x(Math.min(hover, rows.length - 1))}
              y1={top}
              y2={y(0)}
              stroke="#535c50"
            />
            <circle
              cx={x(Math.min(hover, rows.length - 1))}
              cy={y(active.estimate)}
              r="4"
              fill="#d78a29"
            />
          </g>
        )}
      </svg>
      {active && (
        <div className="chart-tip">
          {clock(active.minute)} · прогноз {number(active.estimate)} · факт{" "}
          {number(active.actual)}
        </div>
      )}
    </div>
  );
}
