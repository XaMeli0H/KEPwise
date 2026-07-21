"use client";

import { useState } from "react";

// Пример «PQ-KEP Bereitschaftsbericht» для лендинга: свёрнут — компактная
// обложка в рамке с фейдом, по кнопке разворачивается целиком (механизм —
// 1:1 как у отчёта о повреждениях, report-preview.tsx). Контент — JSX-мини-
// версия настоящего отчёта (pqkep-report-html.ts): документ всегда немецкий
// (переносится на pq-kep.de), поэтому строки — DE-константы, не i18n;
// локализуются только кнопка и подпись снаружи (copy.ts → pqkep.reportNote).

const AMPEL = { ok: "#059669", warn: "#d97706" } as const;

// Мини-обложка + Ampel-строки — по образцу стр. 1–2 настоящего отчёта.
function ReportDoc() {
  const percent = 93;
  return (
    <div className="bg-white text-left">
      {/* Обложка — тёмная, как в настоящем отчёте */}
      <div className="bg-[#101c39] p-5 text-white">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-bold tracking-tight">
            KEP<i className="font-medium text-blue-300">wise</i>
          </p>
          <span className="rounded-full bg-[#1c2f54] px-2.5 py-0.5 text-[10px] font-semibold text-[#b9c6dc]">
            Muster
          </span>
        </div>
        <h4 className="mt-3 text-lg font-extrabold leading-tight">
          PQ-KEP Bereitschaftsbericht
        </h4>
        <p className="mt-1 text-[11px] text-slate-400">
          Muster Transport GmbH · Berlin · Auftraggeber: GLS
        </p>
        <div className="mt-4 flex items-center gap-4">
          <div
            aria-hidden
            className="grid size-[74px] shrink-0 place-items-center rounded-full"
            style={{ background: `conic-gradient(#34d399 0 ${percent}%, #2a3f6b ${percent}% 100%)` }}
          >
            <div className="grid size-[56px] place-items-center rounded-full bg-[#101c39] text-center leading-none">
              <span>
                <b className="text-sm font-extrabold">{percent}%</b>
                <small className="block text-[9px] text-slate-400">bereit</small>
              </span>
            </div>
          </div>
          <ul className="min-w-0 space-y-1 text-[10px] font-semibold">
            <li className="text-emerald-300">● Fuhrpark: 35 Fahrzeuge erfasst</li>
            <li className="text-emerald-300">● Personal: 15 Beschäftigte kategorisiert</li>
            <li className="text-amber-300">● Nachweise: 8 von 9 aktuell</li>
            <li className="text-emerald-300">● Alle Fahrer-Ausweise gültig</li>
          </ul>
        </div>
      </div>

      {/* Statusübersicht — светлая «бумага» с Ampel-строками */}
      <div className="p-5">
        <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">
          Statusübersicht
        </p>
        <ul className="mt-2 divide-y divide-slate-100 text-[11px] text-slate-700">
          {(
            [
              ["Handelsregisterauszug · jährlich", "21.06.2026 ✓", "ok", false],
              ["UB Krankenkasse (AOK) · alle 3 Monate!", "fällig in 12 Tagen", "warn", true],
              ["Qualifizierte UB der BG Verkehr", "gültig bis 31.12.2026 ✓", "ok", false],
              ["Eigenerklärungen (unterzeichnet) · jährlich", "30.01.2026 ✓", "ok", false],
              ["§ 2a-Hinweise an Fahrer", "15 von 15 protokolliert ✓", "ok", false],
            ] as const
          ).map(([name, status, kind, bold]) => (
            <li key={name} className="flex items-center justify-between gap-3 py-2">
              <span className={`flex min-w-0 items-center gap-2 ${bold ? "font-bold" : ""}`}>
                <span
                  aria-hidden
                  className="size-2 shrink-0 rounded-full"
                  style={{ background: AMPEL[kind] }}
                />
                <span className="min-w-0">{name}</span>
              </span>
              <span
                className={`shrink-0 ${kind === "warn" ? "font-bold text-amber-700" : "text-slate-500"}`}
              >
                {status}
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-4 border-t border-slate-100 pt-3 text-[9px] text-slate-400">
          Erstellt mit KEPwise · Struktur: Eigenerklärungen 3.1.2_111_v15.1 · Seite 1/5
        </p>
      </div>
    </div>
  );
}

export function PqkepReportPreview({
  expandLabel,
  collapseLabel,
}: {
  expandLabel: string;
  collapseLabel: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="w-full">
      {open ? (
        <div className="overflow-hidden rounded-2xl shadow-2xl shadow-black/40">
          <ReportDoc />
        </div>
      ) : (
        <div className="mx-auto w-[270px] rounded-2xl shadow-[0_30px_60px_-15px_rgba(2,6,23,0.6),0_0_60px_-10px_rgba(37,99,235,0.35)] sm:w-[290px]">
          <div className="relative h-[300px] overflow-hidden rounded-2xl">
            <ReportDoc />
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-white to-transparent"
            />
          </div>
        </div>
      )}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="mx-auto mt-4 block w-full max-w-xs rounded-full border border-white/20 bg-white/10 px-5 py-2.5 text-sm font-semibold text-white hover:bg-white/15"
      >
        {open ? `${collapseLabel} ▴` : `${expandLabel} ▾`}
      </button>
    </div>
  );
}
