import React, { useEffect, useState } from "react";
import {
  ArrowRight,
  BellRing,
  Check,
  ChevronRight,
  ClipboardList,
  Droplets,
  Users,
  Utensils,
} from "lucide-react";
import { clock, number } from "./chart";

const statuses = { new: "Новый", acknowledged: "В работе", closed: "Закрыт" };

function Action({ event }) {
  if (event.resources) {
    const plan = event.resources;
    return (
      <>
        Применён план на {event.capacity} чел. · волонтёров {plan.volunteers},
        столов {plan.tables}, воды {number(plan.water_stock)} л, порций{" "}
        {plan.food_stock}
      </>
    );
  }
  if (event.capacity) return <>Порог изменён до {event.capacity} чел.</>;
  return (
    <>
      {statuses[event.status]} · {event.owner || "Без ответственного"}
    </>
  );
}

function IncidentCard({ issue, point, busy, onChange, onPlan, onMap }) {
  const [owner, setOwner] = useState(issue.owner || "");
  useEffect(() => setOwner(issue.owner || ""), [issue.owner]);
  const high = issue.peak >= 1.5 * issue.capacity;
  const closed = issue.status === "closed";
  return (
    <section className="panel issue-detail">
      <div className="section-head">
        <div className="overline">
          <BellRing size={14} /> ИНЦИДЕНТ № {issue.id}
        </div>
        <span className={"badge " + (closed ? "" : high ? "red" : "amber")}>
          {closed ? "Закрыт" : high ? "Высокий приоритет" : "Средний приоритет"}
        </span>
      </div>
      <h2>{point.name}</h2>
      <p className="hint">
        {number(point.distance_km)} км от старта · с {clock(issue.opened)}{" "}
        {closed && "до " + clock(issue.closed)}
      </p>
      <div className="issue-peak">
        <div>
          <small>Пиковый прогноз</small>
          <strong>
            {issue.peak} / {issue.capacity}
          </strong>
        </div>
        <div>
          <small>Сверх порога</small>
          <strong>
            +{Math.round(100 * (issue.peak / issue.capacity - 1))}%
          </strong>
        </div>
      </div>
      {!closed && (
        <>
          <form
            className="owner"
            onSubmit={(event) => {
              event.preventDefault();
              onChange(issue.id, { owner });
            }}
          >
            <label>
              Ответственный
              <input
                maxLength={80}
                value={owner}
                placeholder="Имя волонтёра"
                onChange={(e) => setOwner(e.target.value)}
              />
            </label>
            <button
              disabled={busy || owner.trim() === (issue.owner || "")}
              className="light-btn"
            >
              Сохранить
            </button>
          </form>
          <div className="op-actions">
            {issue.status === "new" && (
              <button
                className="primary"
                disabled={busy}
                onClick={() =>
                  onChange(issue.id, { status: "acknowledged", owner })
                }
              >
                <Check size={15} />
                Подтвердить
              </button>
            )}
            <button className="light-btn" onClick={() => onPlan(issue.station)}>
              Подобрать ресурсы
            </button>
            <button
              className="light-btn"
              disabled={busy}
              onClick={() => onChange(issue.id, { status: "closed", owner })}
            >
              Закрыть
            </button>
          </div>
        </>
      )}
      <h3>История решений</h3>
      <ol className="decision-list">
        <li>
          <time>{clock(issue.opened)}</time>Прогноз превысил порог
        </li>
        {issue.actions.map((event, i) => (
          <li key={i}>
            <time>{clock(event.minute)}</time>
            <span>
              <Action event={event} />
            </span>
          </li>
        ))}
        {closed && !issue.actions.some((a) => a.status === "closed") && (
          <li>
            <time>{clock(issue.closed)}</time>Серия превышений завершилась
          </li>
        )}
      </ol>
      <button className="text-link" onClick={() => onMap(issue.station)}>
        Показать на карте <ArrowRight size={14} />
      </button>
    </section>
  );
}

export function Incidents({ data, initialId, ...actions }) {
  const [id, setId] = useState(initialId);
  const [filter, setFilter] = useState(initialId ? "all" : "open");
  const [station, setStation] = useState("");
  const points = Object.fromEntries(data.stations.map((p) => [p.station, p]));
  const rows = data.incidents.filter(
    (issue) =>
      (!station || issue.station === station) &&
      (filter === "all" ||
        (filter === "open"
          ? issue.status !== "closed"
          : issue.status === filter)),
  );
  const current = rows.find((i) => i.id === id) || rows[0];
  return (
    <div className="op-grid">
      <section className="panel">
        <div className="overline">
          <BellRing size={14} /> ДЕЖУРНАЯ СМЕНА
        </div>
        <h2>Инциденты · {rows.length}</h2>
        <div className="op-actions">
          <select
            aria-label="Статус инцидента"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setId(null);
            }}
          >
            <option value="open">Открытые</option>
            <option value="new">Новые</option>
            <option value="acknowledged">В работе</option>
            <option value="closed">Закрытые</option>
            <option value="all">Все статусы</option>
          </select>
          <select
            aria-label="Пункт инцидента"
            value={station}
            onChange={(e) => {
              setStation(e.target.value);
              setId(null);
            }}
          >
            <option value="">Все пункты</option>
            {data.stations
              .filter((p) => p.kind === "aid")
              .map((p) => (
                <option key={p.station} value={p.station}>
                  {p.name}
                </option>
              ))}
          </select>
        </div>
        <div className="issue-list">
          {rows.map((issue) => (
            <button
              key={issue.id}
              aria-pressed={issue.id === current?.id}
              onClick={() => setId(issue.id)}
            >
              <div>
                <b>{points[issue.station].name}</b>
                <small>
                  {clock(issue.opened)} · {statuses[issue.status]} ·{" "}
                  {issue.owner || "Без ответственного"}
                </small>
              </div>
              <strong>+{issue.peak - issue.capacity}</strong>
              <ChevronRight size={16} />
            </button>
          ))}
          {!rows.length && (
            <div className="empty">По этому фильтру инцидентов нет</div>
          )}
        </div>
      </section>
      {current && (
        <IncidentCard
          key={current.id}
          issue={current}
          point={points[current.station]}
          {...actions}
        />
      )}
    </div>
  );
}

const fields = [
  ["volunteers", "Волонтёры", 1, 100],
  ["tables", "Столы", 1, 50],
  ["seconds", "Секунд на человека", 10, 900],
  ["water_ml", "Вода на человека, мл", 0, 5000],
  ["portions", "Порций на человека", 0, 10],
  ["water_stock", "Запас воды, л", 0, 10000],
  ["food_stock", "Запас порций", 0, 10000],
];

function Planner({ data, point, busy, onSave, onMap, api }) {
  const [values, setValues] = useState(point.resources || data.defaults);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    let active = true;
    const valid = fields.every(
      ([key, , min, max]) =>
        values[key] !== "" && values[key] >= min && values[key] <= max,
    );
    if (!valid) {
      setPreview(null);
      setError("Проверьте значения полей");
      return;
    }
    const timer = setTimeout(() => {
      api("runs/" + data.run.id + "/plan/" + point.station, "POST", values)
        .then((result) => {
          if (active) {
            setPreview(result);
            setError("");
          }
        })
        .catch((e) => {
          if (active) {
            setPreview(null);
            setError(e.message);
          }
        });
    }, 140);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    values,
    data.run.id,
    data.run.minute,
    point.capacity,
    point.station,
    api,
  ]);
  const need = preview?.needs;
  const shortage =
    need && (need.queue > 0 || need.extra_water > 0 || need.extra_food > 0);
  function edit(changes) {
    setValues((prev) => ({ ...prev, ...changes }));
    setPreview(null);
    setSaved(false);
  }
  return (
    <div className="op-grid plan-grid">
      <section className="panel">
        <div className="overline">
          <Users size={14} /> СМЕНА И ЗАПАСЫ
        </div>
        <h2>План на 15 минут</h2>
        <form
          className="plan-fields"
          onSubmit={async (e) => {
            e.preventDefault();
            if (
              preview &&
              (await onSave({ station: point.station, resources: values }))
            )
              setSaved(true);
          }}
        >
          {fields.map(([name, label, min, max]) => (
            <label key={name}>
              {label}
              <input
                type="number"
                min={min}
                max={max}
                step={name === "water_stock" ? 0.1 : 1}
                value={values[name]}
                required
                onChange={(e) =>
                  edit({
                    [name]: e.target.value === "" ? "" : Number(e.target.value),
                  })
                }
              />
            </label>
          ))}
          <div className="plan-submit">
            {error && <p role="alert">{error}</p>}
            {preview?.planned > 500 && (
              <p role="alert">
                Для этого пункта можно задать порог до 500 человек.
              </p>
            )}
            <button
              type="submit"
              className="primary"
              disabled={busy || !preview || preview.planned > 500}
            >
              {saved ? "План применён" : "Применить план и порог"}
            </button>
          </div>
        </form>
      </section>
      <section className="panel plan-result">
        <div className="section-head">
          <div className="overline">
            <ClipboardList size={14} /> РАСЧЁТ ПО ПРОГНОЗУ
          </div>
          <button className="text-link" onClick={() => onMap(point.station)}>
            На карту <ArrowRight size={14} />
          </button>
        </div>
        <h2>{point.name}</h2>
        <p className="hint">
          {point.estimate == null
            ? "Прогноз для этого времени недоступен"
            : clock(data.run.minute) +
              " – " +
              clock(data.run.minute + 15) +
              " · ожидается " +
              point.estimate +
              " чел."}
        </p>
        <table className="estimate-table">
          <thead>
            <tr>
              <th>За 15 минут</th>
              <th>Сейчас</th>
              <th>По плану</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Могут принять</td>
              <td>{point.capacity}</td>
              <td>{number(preview?.planned)}</td>
            </tr>
            <tr>
              <td>Останутся в очереди</td>
              <td>{number(preview?.queue)}</td>
              <td>{number(need?.queue)}</td>
            </tr>
          </tbody>
        </table>
        {need && (
          <>
            <h3>Необходимые ресурсы</h3>
            <div className="supply-list">
              {[
                [Users, "Волонтёры", need.volunteers, need.extra_volunteers],
                [ClipboardList, "Столы", need.tables, need.extra_tables],
                [Droplets, "Вода, л", need.water, need.extra_water],
                [Utensils, "Порции", need.food, need.extra_food],
              ].map(([Icon, name, qty, missing]) => (
                <div key={name}>
                  <Icon size={16} />
                  <span>{name}</span>
                  <b>{number(qty)}</b>
                  <span className={"badge " + (missing ? "amber" : "green")}>
                    {missing ? "Нужно ещё " + number(missing) : "Достаточно"}
                  </span>
                </div>
              ))}
            </div>
            {shortage && (
              <button
                type="button"
                className="light-btn"
                onClick={() =>
                  edit({
                    volunteers: Math.max(values.volunteers, need.volunteers),
                    tables: Math.max(values.tables, need.tables),
                    water_stock: Math.max(
                      values.water_stock,
                      Math.ceil(need.water * 10) / 10,
                    ),
                    food_stock: Math.max(values.food_stock, need.food),
                  })
                }
              >
                Заполнить по прогнозу
              </button>
            )}
          </>
        )}
      </section>
    </div>
  );
}

export function Resources({ data, selected, onSelect, ...props }) {
  const aids = data.stations.filter((p) => p.kind === "aid");
  const point =
    aids.find((p) => p.station === selected) ||
    aids.find((p) => p.overloaded) ||
    aids[0];
  return (
    <>
      <label className="journal-picker">
        Пункт питания
        <select
          value={point.station}
          aria-label="Пункт для расчёта"
          onChange={(e) => onSelect(e.target.value)}
        >
          {aids.map((p) => (
            <option key={p.station} value={p.station}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <Planner key={point.station} data={data} point={point} {...props} />
    </>
  );
}
