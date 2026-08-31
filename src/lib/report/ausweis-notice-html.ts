// src/lib/report/ausweis-notice-html.ts — чистый билдер печатного уведомления
// работнику об Ausweismitführungspflicht (§ 2a SchwarzArbG). Самодостаточный
// HTML: инлайн-CSS, одна страница A4, светлая печать, экранные кнопки в
// .noprint (см. паттерн pqkep-report-html.ts / damage-report-html.ts).
// Немецкий юридический текст — дословно из плана этапа 5, не локализуется
// (документ для вручения работнику, язык предписан законом/образцом).

import { resolveLocale, t } from "@/lib/i18n/messages";

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

/** YYYY-MM-DD → DD.MM.YYYY; на нераспознанный формат возвращает исходную строку. */
function dateDe(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  const [, y, mo, d] = m;
  return `${d}.${mo}.${y}`;
}

export interface AusweisNoticeInput {
  /** Локаль интерфейса — только для экранных кнопок; сам документ юридически немецкий. */
  uiLocale?: string;
  orgName: string;
  /** Уже собранная строка адреса (street, plz city) или "" если профиль пуст. */
  orgAddress: string;
  employeeName: string;
  /** ISO-дата (YYYY-MM-DD) — дата создания документа. */
  date: string;
}

export function renderAusweisNoticeHtml(input: AusweisNoticeInput): string {
  const orgName = esc(input.orgName);
  const orgAddress = esc(input.orgAddress);
  const employeeName = esc(input.employeeName);
  const dateHuman = dateDe(input.date);
  const locale = resolveLocale(input.uiLocale);
  const title = "Hinweis auf die Mitführungs- und Vorlagepflicht des Ausweises (§ 2a SchwarzArbG)";
  const docTitle = `${title} — ${input.employeeName} — ${dateHuman}`;

  return `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="only light"><title>${esc(docTitle)}</title>
<style>
  :root { color-scheme: only light; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: #f4f6fa; font-family: "Helvetica Neue", Arial, sans-serif; padding: 24px 12px 48px; }
  .paper { background: #fff; color: #17202b; width: 210mm; max-width: 100%; min-height: 277mm;
    margin: 0 auto; box-shadow: 0 2px 14px rgba(10,20,40,.18); border-radius: 3px;
    padding: 44px 50px 70px; position: relative; font-size: 12.5px; line-height: 1.6; }
  .kwmark { font-weight: 800; font-size: 13px; color: #0f1b35; letter-spacing: .02em; }
  .kwmark i { font-style: normal; color: #2563eb; }
  h1 { font-size: 17px; line-height: 1.35; margin: 26px 0 22px; letter-spacing: -.01em;
    border-bottom: 3px solid #0f1b35; padding-bottom: 14px; }
  p { margin: 0 0 14px; }
  .sig-row { display: flex; gap: 40px; margin-top: 56px; }
  .sig { flex: 1; }
  .sig .line { border-top: 1px solid #17202b; padding-top: 6px; font-size: 10.5px; color: #3d4c61; }
  .pfoot { position: absolute; left: 50px; right: 50px; bottom: 26px; font-size: 8.5px;
    color: #6b7789; border-top: 1px solid #d6dde8; padding-top: 7px; }
  .noprint { position: fixed; top: 12px; right: 12px; display: flex; gap: 8px; z-index: 10; }
  .noprint button { border: 0; border-radius: 12px; background: #2563eb; color: #fff; font-size: 14px;
    font-weight: 600; padding: 11px 16px; cursor: pointer; box-shadow: 0 4px 14px rgba(37,99,235,.35);
    font-family: inherit; }
  .noprint button.ghost { background: #f0f1f4; color: #3c4453; box-shadow: none; }
  @media print {
    body { background: #fff; padding: 0; }
    .noprint { display: none; }
    .paper { box-shadow: none; border-radius: 0; margin: 0 auto; }
  }
</style></head><body>
<div class="noprint"><button onclick="window.print()">${t(locale, "maReportPrintButton")}</button><button class="ghost" onclick="history.length>1?history.back():location.assign('/employees')">${t(locale, "maReportCloseButton")}</button></div>
<div class="paper">
  <div class="kwmark">KEP<i>wise</i></div>
  <h1>${title}</h1>
  <p>Sehr geehrte/r ${employeeName},</p>
  <p>hiermit weisen wir Sie gemäß § 2a Abs. 2 Satz 1 des Gesetzes zur Bekämpfung der
  Schwarzarbeit und illegalen Beschäftigung (SchwarzArbG) nachweislich auf Ihre
  gesetzliche Verpflichtung hin, bei der Erbringung von Dienst- oder Werkleistungen
  Ihren Personalausweis, Pass, Passersatz oder Ausweisersatz mitzuführen und den
  Behörden der Zollverwaltung auf Verlangen vorzulegen (§ 2a Abs. 1 SchwarzArbG).</p>
  <p>Diese Pflicht gilt während der gesamten Tätigkeit in der Kurier-, Express- und
  Paketbranche. Ein Verstoß kann als Ordnungswidrigkeit mit einer Geldbuße geahndet
  werden (§ 8 Abs. 2 Nr. 1a SchwarzArbG).</p>
  <p>Bitte bestätigen Sie den Erhalt dieses Hinweises mit Ihrer Unterschrift. Dieser
  Hinweis wird gemäß § 2a Abs. 2 Satz 2 SchwarzArbG für die Dauer der Erbringung
  der Dienst- oder Werkleistungen aufbewahrt.</p>
  <div class="sig-row">
    <div class="sig"><div class="line">Ort, Datum · Arbeitgeber (${orgName})</div></div>
    <div class="sig"><div class="line">Ort, Datum · Arbeitnehmer/in (${employeeName})</div></div>
  </div>
  <div class="pfoot">Erstellt mit KEPwise am ${dateHuman} · ${orgName}${orgAddress ? `, ${orgAddress}` : ""}</div>
</div>
</body></html>`;
}
