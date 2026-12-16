import React, { useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Clock3,
  Copy,
  FlaskConical,
  Gauge,
  PauseCircle,
  RadioTower,
  RotateCcw,
  Users,
  X,
} from "lucide-react";
import { clock, number } from "./chart";

const scenarios = {
  surge: [
    "Наплыв бегунов",
    "Удвоить поток на одном пункте за 30 минут. У дополнительных бегунов отдельные номера.",
    Users,
  ],
  offline: [
    "Отказ пункта",
    "Приостановить передачу отметок на 30 минут. После восстановления отправить накопившиеся данные.",
    RadioTower,
  ],
  delay: [
    "Задержка отметок",
    "Сдвинуть доставку на 20 минут. Факт рассчитается только после получения отметок.",
    Clock3,
  ],
  duplicates: [
    "Повторная доставка",
    "Отправить каждый из шести шагов в Kafka дважды. Проверить, сколько повторов отсеяла база.",
    Copy,
  ],
  slow: [
    "Снижение скорости",
    "За 30 минут через пункт пройдёт группа, которая обычно проходит за 21 минуту. Остальные отметки сдвинутся на 9 минут.",
    Gauge,
  ],
  weak: [
    "Слабая модель",
    "Во всех пунктах этого сеанса выдавать прогноз 30 человек. Сравнить ошибки на трёх закрытых шагах и вернуть основную модель при ухудшении.",
    RotateCcw,
  ],
  pause: [
    "Пауза обработчика",
    "Остановить чтение общей очереди Kafka на 15 реальных секунд. Затем обработать накопившиеся шаги.",
    PauseCircle,
  ],
};

export function scenarioName(id) {
  return scenarios[id]?.[0];
}

export function ScenarioNotice({ data, onOpen }) {
  const { run, simulation, stations } = data;
  const key = "trailpost.notice." + run.id + "." + run.created_at;
  const [hidden, setHidden] = useState(
    () => sessionStorage.getItem(key) === "1",
  );
  if (hidden) return null;
  const station = stations.find((p) => p.station === run.scenario_station);
  return (
    <div className="simulation-status">
      <button className="notice-open" onClick={onOpen}>
        <FlaskConical size={16} />
        <span>
          {scenarioName(run.scenario)} · {station.name}
          {simulation.waiting && " · данные неполные"}
          {run.rollback_at != null && " · откат в " + clock(run.rollback_at)}
        </span>
        <ArrowUpRight size={14} />
      </button>
      <button
        className="notice-close"
        aria-label="Закрыть уведомление о сценарии"
        title="Закрыть уведомление"
        onClick={() => {
          setHidden(true);
          sessionStorage.setItem(key, "1");
        }}
      >
        <X size={16} />
      </button>
    </div>
  );
}

export function Result({ data, onMap, onControl, busy }) {
  const { run, simulation: test, stations } = data;
  if (!test) return null;
  const station = stations.find((p) => p.station === run.scenario_station);
  const completed = run.minute >= test.end;
  const stats = [
    ["По архиву", test.reference + " чел."],
    ["Получено", test.observed + " чел."],
    ["Ожидают факта", test.pending],
    ["В очереди, шагов", test.lag],
  ];
  let status = "Сверяем поток с архивом";
  if (completed) status = "Отметки совпадают с архивом";
  if (test.waiting) status = "Данные неполные";
  else if (test.drift)
    status =
      "Поток отклонился на " +
      Math.round(
        (Math.abs(test.observed - test.reference) * 100) / test.reference,
      ) +
      "%";
  else if (completed && test.observed !== test.reference)
    status = "Есть расхождение с архивом";
  if (run.scenario === "duplicates")
    status = "Повторных шагов отброшено — " + run.duplicates;
  if (run.scenario === "pause")
    status =
      test.wait > 0
        ? "Пауза · ещё " + Math.ceil(test.wait) + " с"
        : completed
          ? "Очередь обработана"
          : "Подготовка очереди";
  if (run.scenario === "weak") {
    stats.splice(
      0,
      3,
      ["MAE тестовой", number(test.weak_mae)],
      ["MAE основной", number(test.baseline_mae)],
      ["Шагов с фактом", test.windows],
    );
    status =
      run.rollback_at != null
        ? "Автооткат в " + clock(run.rollback_at)
        : "Сравнение моделей";
  }
  return (
    <section className="panel scenario-report">
      <div className="section-head">
        <div>
          <div className="overline">
            <FlaskConical size={14} /> СЕАНС {run.id} ·{" "}
            {clock(run.scenario_start)} – {clock(test.end)}
          </div>
          <h2>
            {scenarioName(run.scenario)} · {station.name}
          </h2>
        </div>
        <span
          className={
            "badge " +
            (test.waiting || test.drift || test.wait > 0 ? "amber" : "green")
          }
        >
          {status}
        </span>
      </div>
      <div className="test-stats">
        {stats.map(([label, value]) => (
          <div key={label}>
            <small>{label}</small>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      <div className="section-head">
        <p className="hint">
          {test.waiting
            ? "Перейдите на 30 минут вперёд, чтобы дождаться доставки."
            : run.scenario === "weak"
              ? "MAE по всем пунктам в тестовом сеансе."
              : "Считаем отметки пункта за выбранные 30 минут. Сигнал об отклонении — от 20% при 5 и более отметках в архиве."}
        </p>
        <div className="op-actions">
          <button className="text-link" onClick={() => onMap(station.station)}>
            На карту <ArrowRight size={14} />
          </button>
          {run.target < run.finish && (
            <button
              className="light-btn"
              disabled={busy.advance}
              onClick={() => onControl({ advance: true })}
            >
              +30 минут
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

export function Scenarios({ data, onCreate, selected, ...props }) {
  const [kind, setKind] = useState(
    data.run.scenario === "normal" ? "surge" : data.run.scenario,
  );
  const [station, setStation] = useState(
    data.stations.some((p) => p.station === selected && p.kind === "aid")
      ? selected
      : data.run.scenario_station || "devils_thumb",
  );
  const [year, setYear] = useState(data.run.year);
  const [start, setStart] = useState(data.run.scenario_start ?? 690);
  const [name, details, Icon] = scenarios[kind];
  return (
    <>
      <Result {...props} data={data} />
      <div className="op-grid">
        <section className="panel">
          <div className="overline">
            <FlaskConical size={14} /> СИМУЛЯТОР
          </div>
          <h2>Выберите сценарий</h2>
          <div className="scenario-list">
            {Object.entries(scenarios).map(([k, [title, , Symbol]]) => (
              <button
                type="button"
                key={k}
                aria-pressed={kind === k}
                onClick={() => setKind(k)}
              >
                <Symbol size={18} />
                {title}
                <ArrowRight size={15} />
              </button>
            ))}
          </div>
        </section>
        <section className="panel scenario-setup">
          <div className="overline">
            <Icon size={15} /> ТЕСТОВЫЙ ЗАБЕГ
          </div>
          <h2>{name}</h2>
          <p className="hint">{details}</p>
          <label>
            Пункт для наблюдения
            <select
              value={station}
              onChange={(e) => setStation(e.target.value)}
            >
              {data.stations
                .filter((p) => p.kind === "aid")
                .map((p) => (
                  <option key={p.station} value={p.station}>
                    {p.name}
                  </option>
                ))}
            </select>
          </label>
          <div className="plan-fields">
            <label>
              Забег
              <select
                value={year}
                onChange={(e) => setYear(Number(e.target.value))}
              >
                <option>2024</option>
                <option>2025</option>
              </select>
            </label>
            <label>
              От старта
              <select
                value={start}
                onChange={(e) => setStart(Number(e.target.value))}
              >
                {Array.from({ length: 59 }, (_, i) => (
                  <option key={i} value={i * 30}>
                    {clock(i * 30)} – {clock(i * 30 + 30)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="hint">
            Создастся отдельный сеанс. Текущий забег встанет на паузу. Нажмите
            «+30 минут», чтобы увидеть последствия.
          </p>
          <button
            className="primary"
            disabled={props.busy.create}
            onClick={() => onCreate({ year, station, scenario: kind, start })}
          >
            {props.busy.create ? "Создаём сеанс…" : "Запустить сценарий"}
            <ArrowRight size={16} />
          </button>
        </section>
      </div>
    </>
  );
}
