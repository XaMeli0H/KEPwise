"use client";

import { useState } from "react";
import type { ReactNode } from "react";

// Пример «PQ-KEP Bereitschaftsbericht» для лендинга: свёрнут — компактная
// обложка в рамке с фейдом; по кнопке разворачивается ПОЛНЫЙ документ —
// все 5 страниц настоящего отчёта (билдер pqkep-report-html.ts, утверждённый
// макет docs/superpowers/specs/assets/pqkep-report-mockup.html). Механизм
// свернуть/развернуть — 1:1 как у отчёта о повреждениях (report-preview.tsx):
// тот же столбец max-w-md, страницы ужимаются в него без горизонтального
// скролла (мелкая типографика вместо масштабирования картинки).
// Документ всегда немецкий (переносится на pq-kep.de), поэтому строки —
// DE-константы, не i18n; локализуются только кнопка и подпись снаружи
// (copy.ts → pqkep.expand/collapse/reportNote).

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
            <li className="text-amber-300">● Nachweise: 9 von 10 aktuell</li>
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

// ————————————————————————————————————————————————————————————————————————
// Развёрнутое состояние: все 5 страниц документа (Muster-данные согласованы
// с тизером — Muster Transport GmbH · Berlin · GLS, 93 %, 35 машин,
// 15 сотрудников). Даты фиксированы, как в образце: Stichtag 22.07.2026.
// ————————————————————————————————————————————————————————————————————————

const STICHTAG = "22.07.2026";
const STRUKTUR = "Struktur: Eigenerklärungen 3.1.2_111_v15.1";
// «Синее — авто из KEPwise, жёлтое — вручную» — как в настоящем отчёте.
const AUTO_TEXT = "text-[#2563eb]";
const MANUAL_BG = "bg-[#fdf6dd]";

// Светлый «лист» с тенью (обложка — тёмный градиент, как .paper.cover).
function Sheet({ dark = false, children }: { dark?: boolean; children: ReactNode }) {
  return (
    <div
      className={`overflow-hidden rounded-xl p-4 shadow-2xl shadow-black/40 sm:p-6 ${
        dark
          ? "bg-[linear-gradient(160deg,#0f1b35_55%,#16264a)] text-[#e6ecf6] ring-1 ring-white/15"
          : "bg-white text-[#17202b]"
      }`}
    >
      {children}
    </div>
  );
}

// Подвал страницы (.pfoot): на узких экранах строки переносятся, не вылезают.
function PageFoot({
  page,
  dark = false,
  withStruktur = false,
}: {
  page: number;
  dark?: boolean;
  withStruktur?: boolean;
}) {
  return (
    <p
      className={`mt-5 flex flex-wrap justify-between gap-x-3 gap-y-0.5 border-t pt-1.5 text-[7px] sm:text-[8px] ${
        dark ? "border-[#2a3f6b] text-[#7f90ad]" : "border-[#d6dde8] text-[#6b7789]"
      }`}
    >
      <span>Erstellt mit KEPwise am {STICHTAG}</span>
      <span>
        Die Einreichung bei pq-kep.de erfolgt durch das Unternehmen
        {withStruktur ? ` · ${STRUKTUR}` : ""}
      </span>
      <span>Seite {page}/5</span>
    </p>
  );
}

// Шапка страницы (.c-head): заголовок + мета справа.
function CHead({ title, meta }: { title: string; meta: ReactNode }) {
  return (
    <div className="mb-3 flex items-end justify-between gap-3 border-b-[3px] border-[#0f1b35] pb-2">
      <h4 className="text-[13px] font-bold leading-tight sm:text-[15px]">{title}</h4>
      <div className="shrink-0 text-right text-[7px] leading-snug text-[#6b7789] sm:text-[8px]">
        {meta}
      </div>
    </div>
  );
}

// Заголовок раздела (.sect) с линией вправо.
function Sect({ children }: { children: ReactNode }) {
  return (
    <div className="mb-1.5 mt-4 flex items-center gap-2 text-[9px] font-bold text-[#0f1b35] sm:text-[11px]">
      <span className="min-w-0">{children}</span>
      <span aria-hidden className="h-px min-w-4 flex-1 bg-[#e3e9f2]" />
    </div>
  );
}

function Dot({ color }: { color: string }) {
  return (
    <span
      aria-hidden
      className="mr-1.5 inline-block size-[7px] rounded-full align-[-1px]"
      style={{ background: color }}
    />
  );
}

// Строка анкеты (.fieldrow): подпись + «поле» с подчёркиванием, значение синее.
function FieldRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="my-1.5 flex items-baseline gap-2.5 text-[8.5px] sm:my-2 sm:gap-3.5 sm:text-[10px]">
      <span className="w-[105px] shrink-0 text-[#3d4c61] sm:w-[165px]">{label}</span>
      <span className={`min-w-0 flex-1 border-b border-[#9aa8ba] px-0.5 pb-px ${AUTO_TEXT}`}>
        {children}
      </span>
    </div>
  );
}

// Плашка-примечание (.c-note).
function Note({ children }: { children: ReactNode }) {
  return (
    <div className="mt-3 border-l-[3px] border-[#0f1b35] bg-[#f1f4f8] px-3 py-2 text-[8px] leading-relaxed text-slate-700 sm:text-[9px]">
      {children}
    </div>
  );
}

// Границы/фон ячеек таблиц (.paper table) — через arbitrary-варианты.
const TABLE =
  "w-full border-collapse text-[7.5px] [font-variant-numeric:tabular-nums] sm:text-[9px] " +
  "[&_td]:border [&_td]:border-[#c7d0dd] [&_td]:px-1 [&_td]:py-0.5 sm:[&_td]:px-1.5 " +
  "[&_th]:border [&_th]:border-[#c7d0dd] [&_th]:bg-[#f1f4f8] [&_th]:px-1 [&_th]:py-0.5 [&_th]:font-bold sm:[&_th]:px-1.5";

// Числовая ячейка: синяя (авто) или жёлтая (введено вручную).
function NumCell({ manual = false, children }: { manual?: boolean; children: ReactNode }) {
  return (
    <td className={`whitespace-nowrap text-right ${manual ? MANUAL_BG : AUTO_TEXT}`}>{children}</td>
  );
}

// ——— Стр. 1: обложка ———

const CHIP_STYLE = {
  ok: { background: "rgba(16,185,129,.13)", color: "#34d399" },
  warn: { background: "rgba(245,158,11,.14)", color: "#fbbf24" },
} as const;

function CoverChip({ kind, children }: { kind: keyof typeof CHIP_STYLE; children: ReactNode }) {
  const s = CHIP_STYLE[kind];
  return (
    <span
      className="inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-[9px] font-semibold sm:text-[10px]"
      style={s}
    >
      <span aria-hidden className="size-[6px] shrink-0 rounded-full" style={{ background: s.color }} />
      <span className="min-w-0">{children}</span>
    </span>
  );
}

function CoverPage() {
  const percent = 93;
  return (
    <Sheet dark>
      <div className="flex items-center justify-between gap-2">
        <p className="text-base font-extrabold tracking-tight text-white">
          KEP<i className="font-medium text-blue-300">wise</i>
        </p>
        <span className="rounded-full bg-[#1c2f54] px-2.5 py-1 text-[9px] font-semibold text-[#b9c6dc] sm:text-[10px]">
          Muster · Stichtag {STICHTAG}
        </span>
      </div>
      <h3 className="mt-8 text-2xl font-extrabold leading-tight [text-wrap:balance] sm:mt-10 sm:text-3xl">
        PQ-KEP Bereitschaftsbericht
      </h3>
      <p className="mt-1.5 text-[11px] leading-relaxed text-[#b9c6dc] sm:text-xs">
        Muster Transport GmbH · Berlin
        <br />
        Auftraggeber: GLS Germany
      </p>
      <div className="mb-2 mt-7 flex flex-wrap items-center gap-x-6 gap-y-4 sm:mt-9">
        <div
          aria-hidden
          className="grid size-[104px] shrink-0 place-items-center rounded-full"
          style={{ background: `conic-gradient(#34d399 0 ${percent}%, #2a3f6b ${percent}% 100%)` }}
        >
          <div className="grid size-[78px] place-items-center rounded-full bg-[#0f1b35] text-center leading-none">
            <span>
              <b className="text-xl font-extrabold">{percent}%</b>
              <small className="mt-1 block text-[8px] uppercase tracking-[0.06em] text-[#93a3bc]">
                bereit
              </small>
            </span>
          </div>
        </div>
        {/* 9 von 10 — с учётом всех 10 позиций стр. 2 (Lizenz «nicht erforderlich» = ok). */}
        <div className="flex min-w-0 flex-col items-start gap-1.5">
          <CoverChip kind="ok">Fuhrpark: 35 Fahrzeuge erfasst</CoverChip>
          <CoverChip kind="ok">Personal: 15 Beschäftigte kategorisiert</CoverChip>
          <CoverChip kind="warn">Nachweise: 9 von 10 aktuell</CoverChip>
          <CoverChip kind="ok">Alle Fahrer-Ausweise gültig</CoverChip>
        </div>
      </div>
      <PageFoot page={1} dark />
    </Sheet>
  );
}

// ——— Стр. 2: Statusübersicht ———

const NACHWEISE = [
  ["Handelsregisterauszug", "jährlich", "21.06.2026 ✓", false],
  ["Gewerbeanmeldung", "bei Änderung", "aktuell ✓", false],
  ["Anbieterverzeichnis Bundesnetzagentur (§ 4 PostModG)", "bei Änderung", "aktuell ✓", false],
  ["IHK-Mitgliedsbescheinigung", "jährlich", "03.02.2026 ✓", false],
  ["Bescheinigung in Steuersachen (Finanzamt)", "jährlich", "28.06.2026 ✓", false],
  ["UB Krankenkasse (AOK)", "alle 3 Monate!", "fällig in 12 Tagen", true],
  ["Qualifizierte UB der BG Verkehr", "bis Gültigkeitsende", "gültig bis 31.12.2026 ✓", false],
  ["Auszug Gewerbezentralregister", "jährlich", "12.03.2026 ✓", false],
  ["Eigenerklärungen (unterzeichnet)", "jährlich", "30.01.2026 ✓", false],
  ["Güterkraftverkehrslizenz", "bis Gültigkeitsende", "nicht erforderlich ✓", false],
] as const;

function Tile({ value, label, warn = false }: { value: string; label: string; warn?: boolean }) {
  return (
    <div
      className={`rounded-md border px-2 py-1.5 sm:px-3 sm:py-2 ${
        warn ? "border-[#f2d491] bg-[#fffbeb]" : "border-[#dde4ee]"
      }`}
    >
      <b className="block text-sm font-extrabold [font-variant-numeric:tabular-nums] sm:text-base">
        {value}
      </b>
      <span className="text-[6.5px] uppercase tracking-[0.05em] text-[#6b7789] sm:text-[8px]">
        {label}
      </span>
    </div>
  );
}

function StatusPage() {
  return (
    <Sheet>
      <CHead
        title="Statusübersicht"
        meta={
          <>
            Muster Transport GmbH
            <br />
            Stichtag {STICHTAG} · erstellt mit KEPwise
          </>
        }
      />
      <div className="grid grid-cols-3 gap-2">
        <Tile value="93%" label="PQ-Bereitschaft" />
        <Tile value="1/10" label="Nachweise offen" warn />
        <Tile value="0" label="Fahrer ohne Ausweis" />
      </div>
      <Sect>Nachweise (Aktualisierungszyklus laut Grundlagen 4.1)</Sect>
      <ul className="divide-y divide-[#e8edf4] text-[8.5px] text-slate-700 sm:text-[10px]">
        {NACHWEISE.map(([name, cycle, status, warn]) => (
          <li key={name} className="flex items-center justify-between gap-2 py-1.5">
            <span className={`min-w-0 ${warn ? "font-bold" : ""}`}>
              <Dot color={warn ? AMPEL.warn : AMPEL.ok} />
              {name} <span className="text-[7px] text-[#6b7789] sm:text-[8px]">· {cycle}</span>
            </span>
            <span
              className={`shrink-0 text-right ${warn ? "font-bold text-amber-700" : "text-slate-500"}`}
            >
              {status}
            </span>
          </li>
        ))}
      </ul>
      <Sect>Sofort handeln</Sect>
      <ul className="text-[8.5px] text-slate-700 sm:text-[10px]">
        <li className="flex items-center justify-between gap-2 py-1.5">
          <span className="min-w-0">
            <Dot color={AMPEL.warn} />
            <b>UB Krankenkasse</b> — Folgebescheinigung anfordern
          </span>
          <span className="shrink-0 text-slate-500">bis 03.08.2026</span>
        </li>
      </ul>
      <Note>
        § 2a SchwarzArbG (Ausweismitführungspflicht): schriftliche Mitarbeiter-Hinweise
        dokumentiert für <b>15 von 15 Fahrern</b>.
      </Note>
      <PageFoot page={2} />
    </Sheet>
  );
}

// ——— Стр. 3: Datenblatt Unternehmen ———

function CompanyPage() {
  return (
    <Sheet>
      <CHead
        title="Datenblatt — Informationen zum Unternehmen"
        meta={
          <>
            {STRUKTUR}
            <br />
            zum Übertragen in das Portal pq-kep.de
          </>
        }
      />
      <Sect>Informationen zum Unternehmen</Sect>
      <FieldRow label="Name des Unternehmens">Muster Transport GmbH</FieldRow>
      <FieldRow label="Rechtsform">GmbH</FieldRow>
      <FieldRow label="Im Handelsregister eingetragen">ja ☒ · HRB 98765, Amtsgericht Berlin</FieldRow>
      <FieldRow label="Straße / Nr.">Musterallee 5</FieldRow>
      <FieldRow label="PLZ / Ort">10115 Berlin</FieldRow>
      <FieldRow label="Homepage">www.muster-transport.de</FieldRow>
      <FieldRow label="Niederlassungen">keine</FieldRow>
      <Sect>Kontaktdaten Ansprechpartner</Sect>
      <FieldRow label="Name, Vorname">Muster, Max</FieldRow>
      <FieldRow label="Funktion">Geschäftsführer</FieldRow>
      <FieldRow label="Telefonnummer">+49 175 000 00 00</FieldRow>
      <FieldRow label="E-Mail-Adresse">info@muster-transport.de</FieldRow>
      <Sect>Name des Auftraggebers</Sect>
      <FieldRow label={<>&nbsp;</>}>GLS Germany</FieldRow>
      <p className={`mt-3 text-[7.5px] sm:text-[8px] ${AUTO_TEXT}`}>
        ● automatisch aus dem PQ-Profil der Organisation
      </p>
      <PageFoot page={3} withStruktur />
    </Sheet>
  );
}

// ——— Стр. 4: Personal-матрица + Fahrzeuge ———

// [подпись, 2024, 2025, 2026] — gesamt = KEP (компания работает только в KEP).
const MATRIX = [
  ["Vollzeitkräfte", 10, 12, 12],
  ["Teilzeitkräfte", 2, 2, 2],
  ["vorübergehend Beschäftigte", 0, 0, 0],
  ["verliehene Beschäftigte", 0, 0, 0],
  ["nicht sozialversicherungspflichtige Beschäftigte (Minijobber)", 0, 0, 0],
] as const;
const MATRIX_OTHER = [
  ["überlassene / entliehene Beschäftigte", 0, 0, 0],
  ["Geschäftsführer ausführend tätig", 1, 1, 1],
] as const;

function MatrixRow({ row }: { row: readonly [string, number, number, number] }) {
  const [label, y24, y25, y26] = row;
  return (
    <tr>
      <td>{label}</td>
      <NumCell manual>{y24}</NumCell>
      <NumCell manual>{y24}</NumCell>
      <NumCell>{y25}</NumCell>
      <NumCell>{y25}</NumCell>
      <NumCell>{y26}</NumCell>
      <NumCell>{y26}</NumCell>
    </tr>
  );
}

function PersonnelPage() {
  return (
    <Sheet>
      <CHead
        title="Datenblatt — Beschäftigte und Fahrzeuge"
        meta={
          <>
            {STRUKTUR}
            <br />
            Stichtag {STICHTAG}
          </>
        }
      />
      <Sect>Anzahl der jahresdurchschnittlich beschäftigten Personen (gesamt / im Bereich KEP)</Sect>
      <table className={TABLE}>
        <thead>
          <tr>
            <th rowSpan={2} className="w-[34%] text-left">
              Nachweispflichtige Beschäftigte
            </th>
            <th colSpan={2} className="text-center">
              2024
            </th>
            <th colSpan={2} className="text-center">
              2025
            </th>
            <th colSpan={2} className="text-center">
              aktuell 2026
            </th>
          </tr>
          <tr>
            <th className="text-right">gesamt</th>
            <th className="text-right">KEP</th>
            <th className="text-right">gesamt</th>
            <th className="text-right">KEP</th>
            <th className="text-right">gesamt</th>
            <th className="text-right">KEP</th>
          </tr>
        </thead>
        <tbody>
          {MATRIX.map((row) => (
            <MatrixRow key={row[0]} row={row} />
          ))}
          <tr>
            <th colSpan={7} className="text-left">
              Andere Beschäftigte
            </th>
          </tr>
          {MATRIX_OTHER.map((row) => (
            <MatrixRow key={row[0]} row={row} />
          ))}
        </tbody>
      </table>
      <Sect>Anzahl der zum Einsatz kommenden Fahrzeuge</Sect>
      <table className={`${TABLE} max-w-[260px]`}>
        <thead>
          <tr>
            <th className="text-left">Art der Fahrzeuge</th>
            <th className="w-[70px] text-right">Anzahl</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>bis 3,5 Tonnen</td>
            <NumCell>35</NumCell>
          </tr>
          <tr>
            <td>ab 3,5 Tonnen</td>
            <NumCell>0</NumCell>
          </tr>
        </tbody>
      </table>
      <p className="mt-3 text-[7.5px] text-[#6b7789] sm:text-[8px]">
        <span className={AUTO_TEXT}>
          ● 2025/2026 automatisch berechnet — Jahresdurchschnitt aus Personal und Fuhrpark
        </span>{" "}
        · <span className={`${MANUAL_BG} px-0.5 text-[#17202b]`}>2024 manuell erfasst</span> (vor
        KEPwise)
      </p>
      <PageFoot page={4} withStruktur />
    </Sheet>
  );
}

// ——— Стр. 5: Nachunternehmer + Umsatz ———

function RevenuePage() {
  return (
    <Sheet>
      <CHead
        title="Datenblatt — Nachunternehmer und Umsätze"
        meta={
          <>
            Struktur: 3.1.2_111_v15.1 + 3.1.2_112
            <br />
            Stichtag {STICHTAG}
          </>
        }
      />
      <Sect>Angaben zu Unterauftragnehmern / Nachunternehmern</Sect>
      <table className={TABLE}>
        <thead>
          <tr>
            <th className="text-left">Name</th>
            <th className="text-left">Anschrift</th>
            <th className="text-right">Umsatz 2025</th>
            <th className="text-right">Umsatz 2026</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className={MANUAL_BG}>Beispiel Kurier UG</td>
            <td className={MANUAL_BG}>Beispielweg 8, 10247 Berlin</td>
            <NumCell manual>62.000&nbsp;€</NumCell>
            <NumCell manual>31.500&nbsp;€</NumCell>
          </tr>
        </tbody>
      </table>
      <Note>
        Neue Nachunternehmer sind der PQ-Stelle unaufgefordert zu melden; sie müssen selbst
        präqualifiziert sein oder alle Nachweise vorlegen.
      </Note>
      <Sect>Angaben zum Gesamtumsatz (netto)</Sect>
      <table className={TABLE}>
        <thead>
          <tr>
            <th />
            <th className="text-right">2024</th>
            <th className="text-right">2025</th>
            <th className="text-right">01.01.–22.07.2026</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Gesamtumsatz des Unternehmens</td>
            <NumCell manual>780.000&nbsp;€</NumCell>
            <NumCell manual>940.000&nbsp;€</NumCell>
            <NumCell manual>510.000&nbsp;€</NumCell>
          </tr>
          <tr>
            <td>Davon mit KEP-Diensten</td>
            <NumCell manual>765.000&nbsp;€</NumCell>
            <NumCell manual>921.000&nbsp;€</NumCell>
            <NumCell manual>498.000&nbsp;€</NumCell>
          </tr>
        </tbody>
      </table>
      <Sect>Legende</Sect>
      <p className="space-y-0.5 text-[7.5px] leading-relaxed text-[#6b7789] sm:text-[8.5px]">
        <span className={`block ${AUTO_TEXT}`}>
          ● Wert automatisch aus KEPwise (Personal / Fuhrpark / Profil)
        </span>
        <span className="block">
          <span className={`${MANUAL_BG} px-0.5 text-[#17202b]`}>Wert manuell erfasst</span> — wird
          pro Jahr gespeichert
        </span>
        <span className="block">
          Reihenfolge aller Felder entspricht dem Portal pq-kep.de — zum direkten Übertragen.
        </span>
      </p>
      <PageFoot page={5} withStruktur />
    </Sheet>
  );
}

// Полный документ: 5 «листов» столбиком (как разворот отчёта о повреждениях).
function ReportDocFull() {
  return (
    <div className="space-y-4 text-left sm:space-y-5">
      <CoverPage />
      <StatusPage />
      <CompanyPage />
      <PersonnelPage />
      <RevenuePage />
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
        <ReportDocFull />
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
