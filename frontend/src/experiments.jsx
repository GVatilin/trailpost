import React, { useState } from "react";
import { FlaskConical, History } from "lucide-react";
import { number } from "./chart";

const sourceNames = {
  manual: "Вручную",
  airflow: "По расписанию",
  startup: "При запуске",
};
const stamp = (value) =>
  new Date(value).toLocaleString("ru-RU", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

export function Experiments({ info }) {
  const [version, setVersion] = useState("");
  const rows = info.experiments.filter(
    (r) => !version || r.version === version,
  );
  return (
    <>
      <section className="panel experiment-table">
        <div className="section-head">
          <div>
            <div className="overline">
              <FlaskConical size={14} /> РЕЗУЛЬТАТЫ ОБУЧЕНИЯ
            </div>
            <h2>Сравнение экспериментов</h2>
          </div>
          <select
            aria-label="Версия эксперимента"
            value={version}
            onChange={(e) => setVersion(e.target.value)}
          >
            <option value="">Все версии</option>
            {info.versions.map((v) => (
              <option key={v.version}>{v.version}</option>
            ))}
          </select>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {[
                  "Запуск",
                  "Версия",
                  "Данные · SHA-256",
                  "MAE",
                  "Полнота",
                  "Точность",
                  "Время",
                  "Решение",
                ].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <b>
                      #{r.id} · {sourceNames[r.source]}
                    </b>
                    <small>{stamp(r.created_at)}</small>
                  </td>
                  <td>
                    {r.version}
                    <small>
                      {r.model_number
                        ? "Реестр № " + r.model_number
                        : "Синхронизация"}
                    </small>
                  </td>
                  <td title={r.fingerprint}>
                    <code>{r.fingerprint.slice(0, 12)}</code>
                  </td>
                  <td>{r.metrics.mae.toFixed(3).replace(".", ",")}</td>
                  <td>{number(r.metrics.recall * 100)}%</td>
                  <td>{number(r.metrics.precision * 100)}%</td>
                  <td>{number(r.duration_ms)} мс</td>
                  <td>{r.decision}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="panel">
        <div className="overline">
          <History size={13} /> ИСТОРИЯ ОБНОВЛЕНИЙ
        </div>
        <h2>Переключения модели</h2>
        <ol className="decision-list changes">
          {info.changes.map((event) => (
            <li key={event.id}>
              <time>{stamp(event.created_at)}</time>
              <span>
                <b>{event.version}</b> · {event.reason}
              </span>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
