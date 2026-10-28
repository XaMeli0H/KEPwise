// Акт ремонта — печатный документ по завершённому ремонту (решение владельца 11.10: «ремонты
// в формате отчётов в истории, как передачи авто»). Собирается на лету из базы, а не из
// снимка: завершённый ремонт закрыт (253), его данные меняются только через шаг назад и
// повторное завершение — тогда и акт должен показать новое. Чистая функция, без I/O.
import { approxUnitPrice } from "@/lib/reports/vehicle/repair-sums";
import { formatDate, formatDateTime, formatNumber } from "@/lib/i18n/datetime";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import type { RepairDetail } from "@/lib/maintenance/query";
import { REPAIR_STAGE_KEY, WS_UNIT_KEY } from "@/lib/workshop/labels";
import { formatQty } from "@/lib/workshop/repair-ui";
import { baseDoc, esc, safeName, type ReportChrome } from "./damage-report-html";
import { repairCauseKey } from "@/lib/workshop/repair-cause";

export function repairActFilename(plate: string, occurredOn: string): string {
  return `kepwise-repair-${safeName(plate || "vehicle")}-${safeName(occurredOn)}.html`;
}

const kv = (label: string, value: string) =>
  value ? `<p class="kv"><b>${esc(label)}:</b> ${esc(value)}</p>` : "";

const money = (n: number, locale: Locale) => `${formatNumber(n, locale, 2)} €`;

export function buildRepairActHtml(
  detail: RepairDetail,
  opts: { locale: Locale; tz: string | null; companyName: string; chrome: ReportChrome | null },
): string {
  const { locale, tz } = opts;
  const { repair, parts, events, resets, vehicle: v } = detail;
  const tr = (key: string) => t(locale, key);
  const stageName = (s: string) =>
    s in REPAIR_STAGE_KEY ? tr(REPAIR_STAGE_KEY[s as keyof typeof REPAIR_STAGE_KEY]) : s;

  const plate = v?.plateNumber || "—";
  const model = v ? [v.make, v.model, v.year ? String(v.year) : ""].filter(Boolean).join(" ") : "";
  const title = `${tr("repairAct")} · ${plate}`;

  const live = parts.filter((p) => !p.removed_at);
  const unknown = live.filter((p) => !p.price_known).length;
  const labor = Number(repair.labor_cost ?? 0);

  const head =
    `<h1>${esc(tr("repairAct"))}</h1>` +
    `<p class="sub">${esc([...new Set([opts.companyName, v?.locationLabel].filter(Boolean))].join(" · "))}</p>` +
    kv(tr("repairVehicle"), v ? [plate, model].filter(Boolean).join(" · ") : tr("repairUnknownVehicle")) +
    kv(
      tr("repairCause"),
      // С 264 причина есть и у записанной работы — рядом пометка «Записанная работа».
      repair.kind === "recorded"
        ? `${tr(repairCauseKey(repair.cause))} · ${tr("repairKindRecorded")}`
        : tr(repairCauseKey(repair.cause)),
    ) +
    kv(tr("repairActWorkDate"), formatDate(repair.occurred_on, tz, locale)) +
    kv(tr("repairActOdoStart"), repair.odometer != null ? `${formatNumber(repair.odometer, locale)} km` : "") +
    kv(
      tr("repairActOdoEnd"),
      repair.finished_odometer != null ? `${formatNumber(repair.finished_odometer, locale)} km` : "",
    ) +
    kv(tr("repairActService"), [repair.service_name, repair.invoice_number].filter(Boolean).join(" · ")) +
    (repair.under_warranty ? `<p class="kv">${esc(tr("repairWarranty"))}</p>` : "") +
    (repair.work_warranty_until
      ? `<p class="kv">${esc(tFormat(locale, "repairWarrantyUntil", { date: formatDate(repair.work_warranty_until, tz, locale) }))}</p>`
      : "");

  const work =
    `<h2>${esc(tr("repairActWork"))}</h2><p>${esc(repair.description)}</p>` +
    (repair.comment ? `<p class="kv" style="color:#667085">${esc(repair.comment)}</p>` : "");

  const partRows = live
    .map((p, i) => {
      const source =
        p.source === "stock" ? tr("repairPartFromStock") : p.supplier || tr("repairPartAddOneOff");
      return (
        `<tr><td>${i + 1}</td><td>${esc(p.name)}${p.part_number ? `<br><span style="color:#667085">${esc(p.part_number)}</span>` : ""}</td>` +
        `<td>${esc(source)}</td>` +
        `<td style="text-align:right;white-space:nowrap">${esc(formatQty(Number(p.quantity), locale))} ${esc(tr(WS_UNIT_KEY[p.unit]))}</td>` +
        `<td style="text-align:right;white-space:nowrap">${p.price_known ? esc((approxUnitPrice({ quantity: Number(p.quantity), unit_price: Number(p.unit_price), line_total: p.lineTotal }) ? "~" : "") + money(Number(p.unit_price), locale)) : esc(tr("repairPartPriceUnknown"))}</td>` +
        `<td style="text-align:right;white-space:nowrap">${p.price_known ? esc(money(p.lineTotal, locale)) : "—"}</td></tr>`
      );
    })
    .join("");
  const partsBlock =
    `<h2>${esc(tr("repairParts"))}</h2>` +
    (live.length === 0
      ? `<p class="kv" style="color:#667085">${esc(tr("repairActNoParts"))}</p>`
      : `<table><tr><th>№</th><th>${esc(tr("repairActColPart"))}</th><th>${esc(tr("repairActColSource"))}</th>` +
        `<th style="text-align:right">${esc(tr("wsMoveQuantity"))}</th><th style="text-align:right">${esc(tr("wsUnitPrice"))}</th>` +
        `<th style="text-align:right">${esc(tr("repairActColSum"))}</th></tr>${partRows}</table>`);

  const totals =
    // Строка «Работа» — только если стоимость работы записана (поля в формах нет с 16.10).
    `<table style="width:auto;margin-left:auto">` +
    (labor !== 0
      ? `<tr><td>${esc(tr("repairLabor"))}</td><td style="text-align:right;white-space:nowrap">${esc(money(labor, locale))}</td></tr>`
      : "") +
    `<tr><td>${esc(tr("repairTotalParts"))}</td><td style="text-align:right;white-space:nowrap">${esc(money(detail.partsCost, locale))}</td></tr>` +
    `<tr><th>${esc(tr("repairTotalLabel"))}</th><th style="text-align:right;white-space:nowrap">${esc(money(detail.total, locale))}</th></tr></table>` +
    (unknown > 0
      ? `<p class="kv" style="color:#b45309;text-align:right">${esc(tFormat(locale, "repairTotalsUnknown", { n: unknown }))}</p>`
      : "");

  const liveResets = resets.filter((r) => !r.reverted_at);
  const resetsBlock =
    liveResets.length > 0 || repair.counter_before != null
      ? `<h2>${esc(tr("repairResetsDone"))}</h2><ul style="padding-left:18px">` +
        (repair.counter_before != null ? `<li>${esc(tr("repairResetCounter"))}</li>` : "") +
        liveResets.map((r) => `<li>${esc(r.itemTitle)}</li>`).join("") +
        `</ul>`
      : "";

  const isEdit = (e: { from_stage: string | null; to_stage: string; reason: string }) =>
    e.from_stage === "done" && e.to_stage === "done" && e.reason === "edited";
  const journalRows = [...events]
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .map((e) => {
      const what = isEdit(e)
        ? tr("repairJournalEdited")
        : e.from_stage
          ? `${stageName(e.from_stage)} → ${stageName(e.to_stage)}`
          : `${tr("repairJournalCreated")} · ${stageName(e.to_stage)}`;
      return (
        `<tr><td style="white-space:nowrap">${esc(formatDateTime(e.created_at, tz, locale))}</td>` +
        `<td>${esc(what)}${e.reason && !isEdit(e) ? `<br><span style="color:#667085">${esc(e.reason)}</span>` : ""}</td>` +
        `<td>${esc(e.actorName || "—")}</td></tr>`
      );
    })
    .join("");
  const journal = journalRows
    ? `<h2>${esc(tr("repairJournal"))}</h2><table><tr><th>${esc(tr("repairActColWhen"))}</th><th>${esc(tr("repairActColStep"))}</th><th>${esc(tr("repairActColWho"))}</th></tr>${journalRows}</table>`
    : "";

  return baseDoc(locale, title, head + work + partsBlock + totals + resetsBlock + journal, repair.id, null, opts.chrome);
}
