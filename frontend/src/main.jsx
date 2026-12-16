import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Activity,
  BellRing,
  FlaskConical,
  Users,
  Database,
  Flag,
  History,
  Layers3,
  LayoutDashboard,
  MapPin,
  MountainSnow,
  Pause,
  Play,
  RefreshCw,
  Settings2,
  Timer,
  X,
} from "lucide-react";
import "@fontsource-variable/inter";
import "./style.css";
import { FlowChart, clock, number } from "./chart";

import { CourseMap } from "./course-map";
import { Incidents, Resources } from "./operations";
import { ScenarioNotice, Scenarios, scenarioName } from "./scenarios";
import { Experiments } from "./experiments";
import "./operations.css";
const tabs = [
  ["overview", "Карта", LayoutDashboard],
  ["issues", "Инциденты", BellRing],
  ["resources", "Ресурсы", Users],
  ["scenarios", "Сценарии", FlaskConical],
  ["history", "Журнал", History],
  ["models", "Эксперименты", Layers3],
];

async function api(url, method = "GET", data) {
  const response = await fetch("/api/" + url, {
    method,
    headers: data ? { "Content-Type": "application/json" } : {},
    body: data ? JSON.stringify(data) : undefined,
  });
  if (!response.ok) {
    const detail = (await response.json().catch(() => ({}))).detail;
    throw new Error(
      Array.isArray(detail)
        ? "Проверьте значения полей"
        : detail || "Сервис временно недоступен",
    );
  }
  return response.json();
}
function Badge({ children, tone = "" }) {
  return <span className={"badge " + tone}>{children}</span>;
}
function Journal({ data, compact = false }) {
  const [filter, setFilter] = useState("all");
  const [version, setVersion] = useState("all");
  const versions = [...new Set(data.history.map((r) => r.version))];
  const rows = data.history
    .filter(
      (r) =>
        (version === "all" || r.version === version) &&
        (filter === "all" ||
          (filter === "warning" ? r.estimate > r.capacity : r.actual != null)),
    )
    .slice()
    .reverse();
  return (
    <section className="panel journal">
      <div className="section-head">
        <div>
          <div className="overline">
            <History size={13} /> АРХИВ ПУНКТА
          </div>
          <h2>
            Журнал ·{" "}
            {data.stations.find((p) => p.station === data.station)?.name}
          </h2>
        </div>
        {!compact && (
          <div className="filters">
            <select
              aria-label="Версия модели"
              value={version}
              onChange={(e) => setVersion(e.target.value)}
            >
              <option value="all">Все версии</option>
              {versions.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
            <select
              aria-label="Фильтр прогнозов"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="all">Все интервалы</option>
              <option value="warning">Выше порога</option>
              <option value="done">С известным фактом</option>
            </select>
          </div>
        )}
      </div>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              {["Интервал забега", "Прогноз", "Факт", "Модель", "Нагрузка"].map(
                (h) => (
                  <th key={h}>{h}</th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {(compact ? rows.slice(0, 5) : rows).map((r) => (
              <tr key={r.minute}>
                <td className="mono">
                  {clock(r.minute)} – {clock(r.minute + 15)}
                </td>
                <td>
                  <strong>{number(r.estimate)}</strong> чел.
                </td>
                <td>{number(r.actual)}</td>
                <td className="mono">{r.version}</td>
                <td>
                  <Badge tone={r.estimate > r.capacity ? "amber" : "green"}>
                    {r.estimate > r.capacity
                      ? "Выше порога"
                      : "В пределах порога"}
                  </Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && (
          <div className="empty">В выбранном фильтре пока нет прогнозов.</div>
        )}
      </div>
    </section>
  );
}

function Settings({ data, initialTab, onClose, onSave, onCreate, busy }) {
  const [tab, setTab] = useState(initialTab),
    [delayed, setDelayed] = useState(false),
    [capacity, setCapacity] = useState(
      data.stations.find((p) => p.station === data.station)?.capacity ?? 12,
    ),
    [year, setYear] = useState(2024),
    [start, setStart] = useState(720);
  useEffect(() => {
    const key = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  return (
    <div className="overlay" onClick={onClose}>
      <section
        className="modal panel"
        role="dialog"
        aria-modal="true"
        aria-label="Управление сеансом"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="section-head">
          <h2>Управление сеансом</h2>
          <button className="icon-btn" aria-label="Закрыть" onClick={onClose}>
            <X size={19} />
          </button>
        </div>
        <div className="segments">
          <button
            hidden={
              !data.run.course_wide ||
              data.stations.find((p) => p.station === data.station)?.kind !==
                "aid"
            }
            className={tab === "settings" ? "sel" : ""}
            onClick={() => setTab("settings")}
          >
            Порог ·{" "}
            {data.stations.find((p) => p.station === data.station)?.name}
          </button>
          <button
            className={tab === "new" ? "sel" : ""}
            onClick={() => setTab("new")}
          >
            Новый забег
          </button>
        </div>
        {tab === "settings" ? (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (
                await onSave({
                  station: data.station,
                  capacity: Number(capacity),
                })
              )
                onClose();
            }}
          >
            <label>
              Пропускная способность, чел. за 15 минут
              <input
                autoFocus
                type="number"
                min="1"
                max="500"
                required
                value={capacity}
                onChange={(e) => setCapacity(e.target.value)}
              />
            </label>
            <button className="primary" disabled={busy.control}>
              Сохранить порог
            </button>
          </form>
        ) : (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (
                await onCreate({
                  year: Number(year),
                  start: Number(start),
                  delayed,
                })
              )
                onClose();
            }}
          >
            <label>
              Год забега
              <select value={year} onChange={(e) => setYear(e.target.value)}>
                <option>2024</option>
                <option>2025</option>
              </select>
            </label>
            <label>
              Начать показ с отметки
              <select value={start} onChange={(e) => setStart(e.target.value)}>
                <option value="0">00:00 · старт забега</option>
                <option value="120">02:00 · первые пункты</option>
                <option value="720">12:00 · середина трассы</option>
                <option value="1005">16:45 · вечерний поток</option>
                <option value="1440">24:00 · финишный участок</option>
              </select>
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={delayed}
                onChange={(e) => setDelayed(e.target.checked)}
              />{" "}
              Задерживать часть отметок Michigan Bluff на 5 минут
            </label>
            <button className="primary" disabled={busy.create}>
              Создать сеанс
            </button>
          </form>
        )}
      </section>
    </div>
  );
}

function Models({ info, update, busy }) {
  if (!info) return <div className="empty">Загрузка реестра…</div>;
  return (
    <>
      <section className="panel">
        <div className="section-head">
          <div>
            <div className="overline">
              <Layers3 size={13} /> РЕЕСТР
            </div>
            <h2>Версии модели</h2>
          </div>
          <button
            className="primary"
            disabled={busy}
            onClick={() => update("models/train")}
          >
            <RefreshCw size={15} /> Обучить кандидата
          </button>
        </div>
        <div className="version-grid">
          {info.versions.map((v) => (
            <div className="version" key={v.version}>
              <div className="metric-heading">
                <strong>Ridge · {v.version}</strong>
                <Badge tone={v.active ? "green" : ""}>
                  {v.active ? "Активна" : "Доступна"}
                </Badge>
              </div>
              <div className="metric-value">
                {v.validation_mae.toLocaleString("ru-RU", {
                  minimumFractionDigits: 3,
                  maximumFractionDigits: 3,
                })}{" "}
                <small>MAE</small>
              </div>
              <p>
                {v.samples} интервалов · {v.years.join(", ")}
              </p>
              {!v.active && (
                <button
                  className="light-btn"
                  disabled={busy}
                  onClick={() => update("models/" + v.version + "/activate")}
                >
                  Активировать
                </button>
              )}
            </div>
          ))}
        </div>
      </section>
      <Experiments info={info} />
      <section className="panel">
        <div className="section-head">
          <div>
            <div className="overline">
              <Database size={13} /> АРХИВ WESTERN STATES
            </div>
            <h2>Полнота отметок</h2>
          </div>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {["Год", "Участники", ...info.stations, "Данные"].map((t) => (
                  <th key={t}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {info.seasons.map((s) => (
                <tr key={s.year}>
                  <td>
                    <strong>{s.year}</strong>
                  </td>
                  <td>{s.runners}</td>
                  {s.counts.map((n, i) => (
                    <td key={i}>{n}</td>
                  ))}
                  <td>
                    <Badge tone={s.usable ? "green" : "amber"}>
                      {s.counts.filter((n) => n >= s.runners / 2).length} /{" "}
                      {info.stations.length} пунктов
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function App() {
  const [tab, setTab] = useState("overview"),
    [runId, setRunId] = useState(null),
    [selected, setSelected] = useState(null),
    [data, setData] = useState(null),
    [runs, setRuns] = useState([]),
    [models, setModels] = useState(null),
    [issueId, setIssueId] = useState(null),
    [actionError, setActionError] = useState(""),
    [refresh, setRefresh] = useState(0),
    [error, setError] = useState(""),
    [busy, setBusy] = useState({}),
    [settings, setSettings] = useState(false),
    [range, setRange] = useState(120);
  const stationKey = selected || "foresthill";
  const snapshotUrl = (id) =>
    "dashboard?station=" + stationKey + (id ? "&run_id=" + id : "");
  useEffect(() => {
    let active = true,
      timer;
    async function load() {
      let delay = 1100;
      try {
        const [snapshot, sessions] = await Promise.all([
          api(snapshotUrl(runId)),
          api("runs"),
        ]);
        if (active) {
          setData(snapshot);
          setRuns(sessions);
          setError("");
          if (snapshot.run.minute < snapshot.run.target) delay = 250;
        }
      } catch (e) {
        if (active) setError(e.message);
      }
      if (active) timer = setTimeout(load, delay);
    }
    load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [runId, stationKey, refresh]);
  useEffect(() => {
    if (tab !== "models") return;
    let active = true,
      timer;
    async function loadModels() {
      try {
        const info = await api("models");
        if (active) setModels(info);
      } catch (e) {
        if (active) setActionError(e.message);
      }
      if (active) timer = setTimeout(loadModels, 3500);
    }
    loadModels();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [tab, refresh]);
  async function action(key, fn) {
    setBusy((state) => ({ ...state, [key]: true }));
    try {
      await fn();
      setActionError("");
      setRefresh((v) => v + 1);
      return true;
    } catch (e) {
      setActionError(e.message);
      return false;
    } finally {
      setBusy((state) => ({ ...state, [key]: false }));
    }
  }
  const control = (patch) =>
    action(patch.advance ? "advance" : "control", async () => {
      await api("runs/" + data.run.id, "PATCH", patch);
    });
  const create = (values) =>
    action("create", async () => {
      const r = await api("runs", "POST", values);
      setRunId(r.id);
      setIssueId(null);
      setSelected(values.station || null);
      if (!values.scenario) setTab("overview");
    });
  const changeIncident = (id, patch) =>
    action("incident", async () => {
      await api("runs/" + data.run.id + "/incidents/" + id, "PATCH", patch);
    });
  function navigate(target, station) {
    setSelected(station);
    setTab(target);
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  const onMap = (station) => navigate("overview", station);
  const onPlan = (station) => navigate("resources", station);
  const modelAction = (path) =>
    action("models", async () => {
      await api(path, "POST");
    });
  const run = data?.run,
    point = data?.stations.find((s) => s.station === stationKey);
  const ready = run && run.minute >= run.target,
    finished = run?.minute >= run?.finish;
  const current = run?.minute ?? 0;
  const pending =
    data?.incidents.filter((issue) => issue.status === "new").length || 0;
  return (
    <>
      <header className="global">
        <div className="header-inner">
          <a
            href="#overview"
            className="brand"
            onClick={() => {
              setTab("overview");
              setSelected(null);
            }}
          >
            <span className="brand-mark">
              <MountainSnow size={26} strokeWidth={2} />
            </span>
            Trailpost
          </a>
          <nav aria-label="Разделы">
            {tabs.map(([id, label, Icon]) => (
              <button
                className={tab === id ? "active" : ""}
                key={id}
                onClick={() => {
                  setTab(id);
                  setIssueId(null);
                  setActionError("");
                }}
              >
                <Icon size={16} />
                {label}
                {id === "issues" && pending > 0 && (
                  <span className="nav-count" aria-live="polite">
                    {pending}
                  </span>
                )}
              </button>
            ))}
          </nav>
        </div>
      </header>
      <main>
        {(error || actionError) && (
          <div className="error" role="alert">
            {error || actionError}
          </div>
        )}
        <section className="hero">
          <div className="hero-copy">
            <div className="race-kicker">
              <span /> WESTERN STATES 100
            </div>
            <h1>
              Пульт трассы<span>.</span>
            </h1>
            <p>
              <MapPin size={15} /> Сьерра-Невада, Калифорния <i /> 20 пунктов
              питания
            </p>
          </div>
          <div className="race-clock">
            <div className="clock-label">
              <Timer size={15} /> ВРЕМЯ ЗАБЕГА
            </div>
            <strong>{run && current >= 0 ? clock(current) : "—:—"}</strong>
            <span>
              <b className={run?.playing ? "pulse" : ""} />
              {!run
                ? "Подключение"
                : !run.course_wide
                  ? "Архив пункта Foresthill"
                  : finished
                    ? "Забег завершён"
                    : !ready && !run.playing
                      ? "Переход к " + clock(run.target)
                      : run.playing
                        ? "Симуляция идёт"
                        : "Симуляция на паузе"}
            </span>
          </div>
        </section>
        {data ? (
          <>
            <div className="toolbar">
              <div className="session-select">
                <Flag size={17} />
                <select
                  aria-label="Просматриваемый сеанс"
                  value={run.id}
                  onChange={(e) => {
                    setRunId(Number(e.target.value));
                    setIssueId(null);
                  }}
                >
                  {runs.map((r) => (
                    <option key={r.id} value={r.id}>
                      WSER {r.year} · Сеанс {r.id}
                      {r.scenario !== "normal" &&
                        " · " + scenarioName(r.scenario)}
                      {r.course_wide ? "" : " · архив Foresthill"}
                    </option>
                  ))}
                </select>
              </div>
              <div className="actions">
                <button
                  className="icon-btn"
                  aria-label="Настройки и новый сеанс"
                  title="Настройки и новый сеанс"
                  onClick={() => setSettings("new")}
                >
                  <Settings2 size={17} />
                </button>
                <select
                  className="speed"
                  aria-label="Скорость симуляции"
                  disabled={!run.course_wide}
                  value={run.speed}
                  onChange={(e) => control({ speed: Number(e.target.value) })}
                >
                  {[60, 300, 600].map((n) => (
                    <option key={n} value={n}>
                      {n}×
                    </option>
                  ))}
                </select>
                <button
                  className="primary"
                  disabled={busy.control || !run.course_wide}
                  onClick={() =>
                    finished
                      ? setSettings("new")
                      : control({ playing: !run.playing })
                  }
                >
                  {run.playing ? <Pause size={15} /> : <Play size={15} />}{" "}
                  {finished
                    ? "Новый сеанс"
                    : run.playing
                      ? "Пауза"
                      : "Запустить"}
                </button>
              </div>
            </div>
            {data.simulation && tab !== "scenarios" && (
              <ScenarioNotice
                key={run.id}
                data={data}
                onOpen={() => setTab("scenarios")}
              />
            )}
            {tab === "overview" && (
              <>
                <CourseMap
                  data={data}
                  selected={selected}
                  onSelect={setSelected}
                  onLimit={() => setSettings("settings")}
                  onHistory={() => setTab("history")}
                  onPlan={onPlan}
                  onIncident={(id) => {
                    setIssueId(id);
                    setTab("issues");
                  }}
                />
                {selected &&
                  point.kind === "aid" &&
                  data.station === selected && (
                    <>
                      <section className="panel chart-panel">
                        <div className="section-head">
                          <div>
                            <div className="overline">
                              <Activity size={13} /> ДИНАМИКА ПУНКТА
                            </div>
                            <h2>{point.name} · поток участников</h2>
                          </div>
                          <select
                            aria-label="Диапазон графика"
                            value={range}
                            onChange={(e) => setRange(Number(e.target.value))}
                          >
                            <option value={60}>1 час</option>
                            <option value={120}>2 часа</option>
                            <option value={2000}>Весь забег</option>
                          </select>
                        </div>
                        <div className="legend">
                          <span className="l-pred">Прогноз</span>
                          <span className="l-real">Факт</span>
                          <span className="l-limit">
                            Порог на момент прогноза
                          </span>
                        </div>
                        <FlowChart
                          key={selected}
                          rows={data.history.filter(
                            (r) => r.minute >= current - range,
                          )}
                          capacity={point.capacity ?? 0}
                        />
                        <div className="chart-foot">
                          Время от старта <span>Участники / 15 мин</span>
                        </div>
                      </section>
                      <Journal data={data} compact />
                    </>
                  )}
              </>
            )}
            {tab === "history" && (
              <>
                <label className="journal-picker">
                  Пункт питания
                  <select
                    aria-label="Пункт журнала"
                    value={point.kind === "aid" ? stationKey : ""}
                    onChange={(e) => setSelected(e.target.value)}
                  >
                    {point.kind !== "aid" && (
                      <option value="">Выберите пункт</option>
                    )}
                    {data.stations
                      .filter((p) => p.kind === "aid")
                      .map((p) => (
                        <option key={p.station} value={p.station}>
                          {p.name}
                        </option>
                      ))}
                  </select>
                </label>
                {point.kind === "aid" && data.station === stationKey && (
                  <Journal data={data} />
                )}
              </>
            )}
            {tab === "models" && (
              <Models info={models} update={modelAction} busy={busy.models} />
            )}
            {tab === "issues" && (
              <Incidents
                key={run.id}
                data={data}
                busy={busy.incident}
                initialId={issueId}
                onChange={changeIncident}
                onPlan={onPlan}
                onMap={onMap}
              />
            )}
            {tab === "resources" &&
              (run.course_wide ? (
                <Resources
                  key={run.id}
                  data={data}
                  selected={selected}
                  onSelect={setSelected}
                  onSave={control}
                  busy={busy.control}
                  api={api}
                  onMap={onMap}
                />
              ) : (
                <div className="panel empty">
                  Для планирования выберите забег всей трассы.
                </div>
              ))}
            {tab === "scenarios" && (
              <Scenarios
                key={run.id}
                data={data}
                selected={selected}
                onCreate={create}
                onControl={control}
                onMap={onMap}
                busy={busy}
              />
            )}
            {settings && (
              <Settings
                initialTab={settings}
                busy={busy}
                data={{ ...data, station: stationKey }}
                onClose={() => setSettings(false)}
                onSave={control}
                onCreate={create}
              />
            )}
          </>
        ) : (
          <div className="panel empty">Подключаемся к трассе…</div>
        )}
      </main>
      <footer>
        <MountainSnow size={16} /> Trailpost
      </footer>
    </>
  );
}
createRoot(document.getElementById("root")).render(<App />);
