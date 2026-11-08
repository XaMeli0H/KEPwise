// Лист на стену: таблица в формате компании (Tournummer · Auto · Stammfahrer ·
// Ersatzfahrer · Start ab) и три пула справа. Заголовки по-немецки во всех
// локалях — это документ для стены в немецкой компании. Печать и Excel.
import type { Locale } from "@/lib/i18n/messages";
import { t } from "@/lib/i18n/messages";
import { flexPoolLabel, stammLabel, type Sheet } from "@/lib/tourenplanung/sheet";
import { dayIndexLabel, dayNum, zoneText } from "@/lib/tourenplanung/format";
import { PrintButton } from "./print-button";
import { DownloadLink } from "@/components/download/download-link";

const REASON_DE: Record<string, string> = { vacation: "Urlaub", unpaid: "unbezahlt", parental: "Elternzeit", other: "abwesend", sick: "krank" };

export function WallSheet({
  sheet, days, kw, week, orgName, locale, providerBlocked,
}: {
  sheet: Sheet;
  days: string[];
  kw: number;
  week: string;
  orgName: string;
  locale: Locale;
  /** Платформенный аккаунт: больничных в листе нет (RLS, ст. 9 DSGVO) — печать и экран это говорят. */
  providerBlocked: boolean;
}) {
  const dl = (idx: number[]) => dayIndexLabel(idx, days, "de");
  const title = `Tourenplanung KW ${kw} · ${dayNum(days[0], "de")}–${dayNum(days[days.length - 1], "de")} · ${orgName}`;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">{t(locale, "tpSheetHint")}</p>
        <PrintButton targetId="tp-wall-sheet" title={title} label={t(locale, "tpPrint")} pdfHref={`/api/tourenplanung/export?week=${week}&format=pdf`} />
        <DownloadLink href={`/api/tourenplanung/export?week=${week}`} className="rounded-full bg-card px-3 py-1.5 text-xs font-medium shadow-sm">⤓ {t(locale, "tpExcel")}</DownloadLink>
        <DownloadLink href={`/api/tourenplanung/export?week=${week}&format=pdf`} className="rounded-full bg-card px-3 py-1.5 text-xs font-medium shadow-sm">⤓ {t(locale, "tpPdf")}</DownloadLink>
      </div>
      <div id="tp-wall-sheet" className="overflow-x-auto rounded-2xl bg-white p-3 text-black shadow-sm">
        <p className="mb-2 text-sm font-bold">{title}</p>
        {providerBlocked && <p className="mb-2 text-[10px]">{t("de", "sickProviderBlocked")}</p>}
        <table className="w-full min-w-[640px] border-collapse text-[11px]">
          <thead>
            <tr>
              {["tpSheetTour", "tpSheetCar", "tpStamm", "tpErsatz", "tpStartAb"].map((k) => (
                <th key={k} className="border border-black px-1.5 py-1 font-bold">{t("de", k)}</th>
              ))}
              <th className="border border-black px-1.5 py-1 font-bold">Praktikant</th>
            </tr>
          </thead>
          <tbody>
            {sheet.rows.map((r) => (
              <tr key={r.tour_number}>
                <td className="border border-black px-1.5 py-0.5 text-center">{r.tour_number}{r.zone ? ` (${zoneText(r.zone)})` : ""}</td>
                <td className="border border-black px-1.5 py-0.5 text-center">{r.vehicle_label ?? ""}</td>
                {(() => {
                  const stamm = stammLabel(r, dl);
                  return (
                    <td
                      className={`border border-black px-1.5 py-0.5 text-center ${r.absent_days.length || r.gone_days.length ? "bg-[#e53935] text-white" : ""} ${stamm.struck ? "line-through" : ""}`}
                    >
                      {stamm.text}
                    </td>
                  );
                })()}
                <td className="border border-black px-1.5 py-0.5 text-center">
                  {r.ersatz.map((e) => (
                    <span key={e.name} className={`block ${e.struck ? "line-through opacity-60" : ""}`}>{e.name} <span className="text-[9px]">{dl(e.days)}</span></span>
                  ))}
                </td>
                <td className="border border-black px-1.5 py-0.5 text-center">{r.start_ab != null ? dl([r.start_ab]) : ""}</td>
                <td className="border border-black px-1.5 py-0.5 text-center">{r.interns.join(", ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-3 grid grid-cols-3 gap-3 text-[11px]">
          <div>
            <p className="font-bold">{t("de", "tpSheetAbsent")}</p>
            {sheet.pools.absent.map((a) => <p key={a.name}>{a.name} <span className="text-[9px]">({REASON_DE[a.reason]} {dl(a.days)})</span></p>)}
            {!sheet.pools.absent.length && <p>—</p>}
          </div>
          <div>
            <p className="font-bold">Flex</p>
            {sheet.pools.flex.map((f) => <p key={f.name}>{f.name} <span className="text-[9px]">{flexPoolLabel(f, dl)}</span></p>)}
            {!sheet.pools.flex.length && <p>—</p>}
          </div>
          <div>
            <p className="font-bold">Praktikanten</p>
            {sheet.pools.interns.map((i) => <p key={i.name}>{i.name} <span className="text-[9px]">{i.with ? `mit ${i.with}` : "ohne Fahrer"}{i.days.length ? ` ${dl(i.days)}` : ""}</span></p>)}
            {!sheet.pools.interns.length && <p>—</p>}
          </div>
        </div>
      </div>
    </div>
  );
}
