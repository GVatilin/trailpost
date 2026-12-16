import React, { useLayoutEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  Crosshair,
  MapPin,
  Minus,
  Plus,
  Radio,
  X,
} from "lucide-react";
import { clock, number } from "./chart";
import track from "./track.json";

const bounds = { west: -121.4, east: -119.9, north: 39.65, south: 38.45 };
const kindName = {
  start: "Старт",
  timing: "Отсечка времени",
  finish: "Финиш",
  aid: "Пункт питания",
};
const short = { start: "С", timing: "Т", finish: "Ф" };
const clamp = (x, min, max) => Math.min(max, Math.max(min, x));

function positions(stations, project) {
  const pins = stations.map((p) => {
    const [x, y] = project(p.lon, p.lat);
    return { ...p, x, y, ax: x, ay: y };
  });
  for (let pass = 0; pass < 36; pass++) {
    for (let i = 0; i < pins.length; i++) {
      for (let j = i + 1; j < pins.length; j++) {
        const a = pins[i],
          b = pins[j],
          dx = b.x - a.x,
          dy = b.y - a.y;
        const d = Math.hypot(dx, dy) || 0.01;
        if (d >= 30) continue;
        const push = (30 - d) / 2;
        a.x -= (dx / d) * push;
        a.y -= (dy / d) * push;
        b.x += (dx / d) * push;
        b.y += (dy / d) * push;
      }
    }
  }
  return pins;
}

function mapLabels(pins, width, height) {
  const labels = [];
  const candidates = [
    ...pins.filter((p) => p.overloaded),
    ...pins.filter((p) => p.kind === "start" || p.kind === "finish"),
  ];
  const occupied = pins.map((p) => [p.x - 15, p.y - 15, p.x + 15, p.y + 15]);
  occupied.push(
    [width - 112, 0, width, 52],
    [0, 0, 44, 55],
    [width - 170, height - 22, width, height],
  );
  for (const p of candidates) {
    if (p.x < 0 || p.x > width || p.y < 0 || p.y > height) continue;
    const label = p.kind === "finish" ? "Auburn" : p.name;
    const w = Math.max(
        p.overloaded ? 108 : 45,
        Math.ceil(label.length * 7 + 14),
      ),
      h = p.overloaded ? 35 : 18;
    const spots = [
      [0, -h / 2 - 22],
      [0, h / 2 + 22],
      [-w / 2 - 20, 0],
      [w / 2 + 20, 0],
      [-w / 2 - 10, -h / 2 - 23],
      [w / 2 + 10, h / 2 + 23],
      [-w / 2 - 6, h / 2 + 24],
      [w / 2 + 6, -h / 2 - 24],
    ];
    for (const [dx, dy] of spots) {
      const x = p.x + dx - w / 2,
        y = p.y + dy - h / 2,
        box = [x, y, x + w, y + h];
      if (x < 4 || y < 4 || x + w > width - 4 || y + h > height - 4) continue;
      if (
        occupied.some(
          ([l, t, r, b]) => x < r && x + w > l && y < b && y + h > t,
        )
      )
        continue;
      labels.push({ p, label, x, y, w, h });
      occupied.push(box);
      break;
    }
  }
  return labels;
}

function MapSurface({ stations, selected, onSelect }) {
  const host = useRef(null),
    canvas = useRef(null),
    drag = useRef(null);
  const [size, setSize] = useState([800, 435]);
  const [view, setView] = useState({ zoom: 1, dx: 0, dy: 0 });
  const [hover, setHover] = useState(null);
  useLayoutEffect(() => {
    const ro = new ResizeObserver(([entry]) =>
      setSize([entry.contentRect.width, entry.contentRect.height]),
    );
    ro.observe(host.current);
    return () => ro.disconnect();
  }, []);
  const [w, h] = size;
  const scale = Math.min((w - 94) / 0.84, (h - 100) / 0.46) * view.zoom;
  const project = (lon, lat) => [
    (lon + 120.651) * scale + w / 2 + view.dx,
    (39.057 - lat) * scale * 1.287 + h / 2 + view.dy,
  ];
  const pins = positions(stations, project);
  const labels = mapLabels(pins, w, h);
  const focused = pins.find((p) => p.station === hover);
  const [left, top] = project(bounds.west, bounds.north),
    [right, bottom] = project(bounds.east, bounds.south);
  function zoom(factor, x = 0, y = 0) {
    setView((v) => {
      const z = clamp(v.zoom * factor, 1, 6),
        ratio = z / v.zoom;
      return z === 1
        ? { zoom: 1, dx: 0, dy: 0 }
        : { zoom: z, dx: x + (v.dx - x) * ratio, dy: y + (v.dy - y) * ratio };
    });
  }
  function pan(x, y) {
    setView((v) => ({
      ...v,
      dx: clamp(v.dx + x, (-w * v.zoom) / 2, (w * v.zoom) / 2),
      dy: clamp(v.dy + y, (-h * v.zoom) / 2, (h * v.zoom) / 2),
    }));
  }
  useLayoutEffect(() => {
    const el = canvas.current,
      dpr = window.devicePixelRatio || 1;
    el.width = Math.round(w * dpr);
    el.height = Math.round(h * dpr);
    const ctx = el.getContext("2d");
    ctx.scale(dpr, dpr);
    ctx.beginPath();
    for (const [i, [lon, lat]] of track.entries()) {
      const [x, y] = project(lon, lat);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.strokeStyle = "#faf9e7";
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.strokeStyle = "#4a7357";
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.strokeStyle = "#a44730";
    for (const { p, x, y, w, h } of labels.filter((l) => l.p.overloaded)) {
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(x + w / 2, y + h / 2);
      ctx.stroke();
    }
    ctx.strokeStyle = "#576d5d";
    for (const p of pins) {
      if (Math.hypot(p.ax - p.x, p.ay - p.y) < 3) continue;
      ctx.beginPath();
      ctx.moveTo(p.ax, p.ay);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    }
  }, [w, h, view, stations]);
  return (
    <div
      className="map-surface"
      ref={host}
      tabIndex={0}
      role="group"
      aria-label="Интерактивная карта трассы"
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        const keys = {
          ArrowLeft: [45, 0],
          ArrowRight: [-45, 0],
          ArrowUp: [0, 45],
          ArrowDown: [0, -45],
        };
        if (keys[e.key]) {
          e.preventDefault();
          pan(...keys[e.key]);
        }
        if (e.key === "+") zoom(1.5);
        if (e.key === "-") zoom(1 / 1.5);
      }}
      onPointerDown={(e) => {
        if (e.button !== 0 || e.target.closest("button,a")) return;
        drag.current = [e.clientX, e.clientY];
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!drag.current) return;
        pan(e.clientX - drag.current[0], e.clientY - drag.current[1]);
        drag.current = [e.clientX, e.clientY];
      }}
      onPointerUp={() => {
        drag.current = null;
      }}
      onPointerCancel={() => {
        drag.current = null;
      }}
    >
      <img
        className="relief"
        src="/relief.jpg"
        alt=""
        draggable="false"
        style={{ left, top, width: right - left, height: bottom - top }}
      />
      <canvas ref={canvas} aria-hidden="true" />
      <span className="map-north" aria-label="Север">
        ▲<small>С</small>
      </span>
      {pins.map((p, i) => (
        <button
          type="button"
          key={p.station}
          aria-label={
            p.name + " · " + (p.overloaded ? "выше порога" : kindName[p.kind])
          }
          aria-pressed={selected === p.station}
          title={p.name}
          className={[
            "map-pin",
            p.kind,
            p.overloaded
              ? "over"
              : p.estimate == null && p.kind === "aid"
                ? "unknown"
                : "",
            selected === p.station ? "chosen" : "",
            p.incomplete ? "incomplete" : "",
          ].join(" ")}
          style={{ left: p.x, top: p.y }}
          onClick={() => onSelect(p.station)}
          onPointerEnter={() => setHover(p.station)}
          onPointerLeave={() => setHover(null)}
          onFocus={() => setHover(p.station)}
          onBlur={() => setHover(null)}
        >
          {short[p.kind] ?? i - 1}
        </button>
      ))}
      {labels.map(({ p, label, x, y, w, h }) => (
        <button
          type="button"
          className={
            "geo-label " + (p.overloaded ? "alert-label" : "place-label")
          }
          key={p.station}
          style={{ left: x, top: y, width: w, height: h }}
          onClick={() => onSelect(p.station)}
          aria-label={"Подробнее: " + p.name}
        >
          {label}
          {p.overloaded && (
            <small>
              {number(p.estimate)} при пороге {p.capacity}
            </small>
          )}
        </button>
      ))}
      {focused && (
        <div
          className="pin-tooltip"
          style={{
            left: clamp(focused.x, 85, w - 85),
            top: Math.max(32, focused.y - 19),
          }}
        >
          {focused.name}
          {focused.estimate != null && (
            <b>
              {number(focused.estimate)} / {focused.capacity} чел.
            </b>
          )}
        </div>
      )}
      <div className="map-tools">
        <button
          aria-label="Приблизить карту"
          title="Приблизить"
          disabled={view.zoom >= 6}
          onClick={() => zoom(1.5)}
        >
          <Plus size={16} />
        </button>
        <button
          aria-label="Отдалить карту"
          title="Отдалить"
          disabled={view.zoom <= 1}
          onClick={() => zoom(1 / 1.5)}
        >
          <Minus size={16} />
        </button>
        <button
          aria-label="Вся трасса"
          title="Вся трасса"
          onClick={() => setView({ zoom: 1, dx: 0, dy: 0 })}
        >
          <Crosshair size={16} />
        </button>
      </div>
      <div className="map-credit">
        <a
          href="https://www.wser.org/gps-info/"
          target="_blank"
          rel="noreferrer"
        >
          Трек WSER 2027
        </a>{" "}
        ·{" "}
        <a
          href="https://www.usgs.gov/programs/national-geospatial-program/national-map"
          target="_blank"
          rel="noreferrer"
        >
          Рельеф USGS
        </a>
      </div>
    </div>
  );
}

export function CourseMap({
  data,
  selected,
  onSelect,
  onLimit,
  onHistory,
  onPlan,
  onIncident,
}) {
  const detail = useRef(null);
  const { stations, run } = data;
  const finish = stations.find((station) => station.kind === "finish");
  const aids = stations.filter((p) => p.kind === "aid"),
    alerts = aids
      .filter((p) => p.overloaded)
      .sort((a, b) => b.estimate - b.capacity - (a.estimate - a.capacity));
  const point = stations.find((p) => p.station === selected);
  const incident = data.incidents.find(
    (i) => i.station === selected && i.status !== "closed",
  );
  const current = aids.some((p) => p.estimate != null);
  function choose(key) {
    onSelect(key);
    if (window.innerWidth <= 760)
      requestAnimationFrame(() =>
        detail.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
      );
  }
  return (
    <>
      <div className="map-grid">
        <section className="map-panel">
          <div className="map-title">
            <div>
              <div className="overline">
                <MapPin size={13} /> WESTERN STATES 100
              </div>
              <h2>Карта трассы</h2>
            </div>
            <span className="map-distance">
              {number(finish.distance_km)} км
            </span>
          </div>
          <MapSurface
            stations={stations}
            selected={selected}
            onSelect={choose}
          />
          <div className="map-key">
            <span>
              <i className="key-ok" />В пределах порога
            </span>
            <span>
              <i className="key-alert" />
              Выше порога
            </span>
            <span>
              <i className="key-extra" />
              Старт, отсечка, финиш
            </span>
            {aids.some((p) => p.estimate == null) && (
              <span>
                <i className="key-none" />
                Нет прогноза
              </span>
            )}
            {aids.some((p) => p.incomplete) && (
              <span>
                <i className="key-late" />
                Неполные данные
              </span>
            )}
          </div>
        </section>
        <aside className="map-side" ref={detail}>
          {point ? (
            <>
              <div className="side-head">
                <div className="overline">
                  <MapPin size={13} />
                  {kindName[point.kind]}
                </div>
                <button
                  className="icon-btn"
                  aria-label="К сводке трассы"
                  onClick={() => onSelect(null)}
                >
                  <X size={15} />
                </button>
              </div>
              <h2>{point.name}</h2>
              <p className="side-sub">
                {number(point.distance_km)} км от старта
              </p>
              {point.kind === "aid" ? (
                <>
                  {point.incomplete && (
                    <p className="quality-note">
                      Часть отметок ещё в пути. Прогноз может измениться.
                    </p>
                  )}
                  <div
                    className={
                      "status-line " + (point.overloaded ? "over" : "")
                    }
                  >
                    {point.overloaded ? (
                      <AlertTriangle size={15} />
                    ) : point.estimate != null ? (
                      <Check size={16} />
                    ) : (
                      <Radio size={16} />
                    )}
                    {point.estimate == null
                      ? "Нет текущего прогноза"
                      : point.overloaded
                        ? "Ожидается превышение"
                        : "В пределах порога"}
                  </div>
                  <div className="point-count">
                    <strong>{number(point.estimate)}</strong> /{" "}
                    {number(point.capacity)} <small>чел. за 15 мин</small>
                  </div>
                  <p className="side-sub">
                    {point.overloaded
                      ? "Сверх порога — " +
                        number(point.estimate - point.capacity) +
                        " чел."
                      : "Прогноз / пропускная способность"}
                  </p>
                  <dl>
                    <dt>Пришли за 15 мин</dt>
                    <dd>{number(point.recent)}</dd>
                    <dt>Всего прошли</dt>
                    <dd>{number(point.total)}</dd>
                    <dt>Версия прогноза</dt>
                    <dd>{point.version ?? "—"}</dd>
                  </dl>
                  <div className="point-actions">
                    {run.course_wide && (
                      <button className="light-btn" onClick={onLimit}>
                        Изменить порог
                      </button>
                    )}
                    <button className="text-link" onClick={onHistory}>
                      Журнал <ArrowUpRight size={14} />
                    </button>
                  </div>
                  {run.course_wide && (
                    <div className="op-actions">
                      <button
                        className="primary"
                        onClick={() => onPlan(point.station)}
                      >
                        Ресурсы
                      </button>
                      {incident && (
                        <button
                          className="light-btn"
                          onClick={() => onIncident(incident.id)}
                        >
                          Инцидент № {incident.id}
                        </button>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <>
                  <dl>
                    <dt>Участники в архиве забега</dt>
                    <dd>{run.runners}</dd>
                    {point.kind !== "start" && (
                      <>
                        <dt>Прошли за 15 мин</dt>
                        <dd>{number(point.recent)}</dd>
                        <dt>Всего прошли</dt>
                        <dd>{number(point.total)}</dd>
                      </>
                    )}
                  </dl>
                  {point.kind === "timing" && (
                    <p className="side-sub">
                      Положение на карте приблизительное.
                    </p>
                  )}
                </>
              )}
            </>
          ) : (
            <>
              <div className="overline">
                <Radio size={14} /> ОПЕРАТИВНАЯ СВОДКА
              </div>
              <h2>Нагрузка пунктов</h2>
              <p className="side-sub">
                {current
                  ? clock(run.minute) +
                    " – " +
                    clock(run.minute + 15) +
                    " от старта"
                  : "Нет текущего прогноза"}
              </p>
              <div
                className={"alert-count " + (alerts.length ? "has-alert" : "")}
              >
                <strong>{current ? alerts.length : "—"}</strong>
                <span>
                  выше порога
                  <br />
                  из {aids.length} пунктов
                </span>
              </div>
              <div className="alerts-list">
                {alerts.map((p) => (
                  <button key={p.station} onClick={() => choose(p.station)}>
                    <span>
                      <i />
                      {p.name}
                    </span>
                    <b>+{number(p.estimate - p.capacity)}</b>
                  </button>
                ))}
              </div>
              <label className="pick-label">
                Подробности пункта
                <select
                  value=""
                  aria-label="Выбрать пункт на карте"
                  onChange={(e) => choose(e.target.value)}
                >
                  <option value="" disabled>
                    Выбрать на трассе
                  </option>
                  {stations.map((p) => (
                    <option key={p.station} value={p.station}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
        </aside>
      </div>
    </>
  );
}
