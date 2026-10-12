// Оборудование (вкладка «Мастерской», общее на фирму): карточки в стиле макета — имя, строка
// статуса UVV, бейдж срока справа; управление (форма, проверки, списание) в
// раскрывашках внутри карточки. Серверный компонент.
import { t, tFormat } from "@/lib/i18n/messages";
import type { Locale } from "@/lib/i18n/messages";
import { formatDate, formatNumber } from "@/lib/i18n/datetime";
import { daysUntil } from "@/lib/workshop/logic";
import type { EquipmentRow } from "@/lib/workshop/query";
import { EquipmentForm } from "@/components/workshop/equipment-form";
import { VoidCheckButton } from "@/components/workshop/void-check-button";
import { EquipmentFiles } from "@/components/workshop/equipment-files";
import {
  EquipmentCheckForm,
  RetireEquipmentButton,
} from "@/components/workshop/equipment-check-form";

const CHECK_WARN_DAYS = 30;

function monthYear(iso: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale, { month: "2-digit", year: "numeric" }).format(
    new Date(`${iso}T00:00:00Z`),
  );
}

/** Бейдж справа: UVV-срок (приоритет), иначе гарантия, иначе ничего. */
function StatusBadge({ eq, today, locale }: { eq: EquipmentRow; today: string; locale: Locale }) {
  const pill = "shrink-0 rounded-full px-2.5 py-1 text-xs font-medium";
  if (eq.status === "retired") {
    return <span className={`${pill} bg-muted text-muted-foreground`}>{t(locale, "wsRetired")}</span>;
  }
  if (eq.uvv_interval_months) {
    // Просрочка важнее всего — красным (T4, 27.09: раньше дефект закрывал её собой).
    // Открытый дефект — жёлтым, пока не записана пройденная проверка (M4, 27.09).
    if (eq.uvv.kind === "overdue" && eq.nextCheckOn) {
      return (
        <span className={`${pill} bg-danger/15 text-danger`}>
          {tFormat(locale, "wsOverdueDays", { days: String(-daysUntil(eq.nextCheckOn, today)) })}
        </span>
      );
    }
    if (eq.uvv.kind === "defect_open") {
      return <span className={`${pill} bg-warning/15 text-warning`}>{t(locale, "wsUvvDefectBadge")}</span>;
    }
    if (eq.uvv.kind === "first_due" || !eq.nextCheckOn) {
      return <span className={`${pill} bg-warning/15 text-warning`}>{t(locale, "wsCheckFirstDue")}</span>;
    }
    const days = daysUntil(eq.nextCheckOn, today);
    return (
      <span className={`${pill} ${days <= CHECK_WARN_DAYS ? "bg-warning/15 text-warning" : "bg-success/15 text-success"}`}>
        {tFormat(locale, "wsUntilShort", { date: monthYear(eq.nextCheckOn, locale) })}
      </span>
    );
  }
  if (eq.warranty_until) {
    const days = daysUntil(eq.warranty_until, today);
    return (
      <span className={`${pill} ${days < 0 ? "bg-muted text-muted-foreground" : days <= 30 ? "bg-warning/15 text-warning" : "bg-success/15 text-success"}`}>
        {t(locale, "wsWarrantyUntil")} {monthYear(eq.warranty_until, locale)}
      </span>
    );
  }
  return null;
}

export function EquipmentSection({
  equipment,
  canEdit,
  locale,
  today,
}: {
  equipment: EquipmentRow[];
  canEdit: boolean;
  locale: Locale;
  today: string;
}) {
  const active = equipment.filter((e) => e.status === "active");
  const retired = equipment.filter((e) => e.status === "retired");
  const ring = (eq: EquipmentRow) => {
    if (eq.status !== "active" || !eq.uvv_interval_months || !eq.nextCheckOn) return "";
    return daysUntil(eq.nextCheckOn, today) < 0 ? "ring-1 ring-danger/50" : "";
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
          {t(locale, "wsEquipmentSection")} · {active.length}
        </p>
      </div>

      {canEdit && (
        <details className="group rounded-2xl bg-card p-4 shadow-sm">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
            ＋ {t(locale, "wsAddEquipment")}
            <span className="text-xs text-muted-foreground transition group-open:rotate-90">›</span>
          </summary>
          <div className="mt-3">
            <EquipmentForm />
          </div>
        </details>
      )}

      {active.length === 0 && (
        <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">
          {t(locale, "wsNoEquipment")}
        </p>
      )}

      {[...active, ...retired].map((eq) => (
        <div
          key={eq.id}
          className={`rounded-2xl bg-card p-4 shadow-sm ${ring(eq)} ${eq.status === "retired" ? "opacity-60" : ""}`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{eq.name}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {/* «Пройден» — только по пройденной проверке: запись с замечаниями
                    дефект, а не допуск (M4, 27.09). */}
                {eq.uvv_interval_months && eq.uvv.lastPassedOn
                  ? tFormat(locale, "wsUvvPassedOn", { date: formatDate(eq.uvv.lastPassedOn, null, locale) })
                  : eq.uvv_interval_months && eq.uvv.defectOn
                    ? null
                    : eq.uvv_interval_months
                      ? // Интервал задан, проверок ещё нет (F-E1, 27.09): «проверки не
                        // требуются» рядом с «Нужна первая проверка» противоречило само себе.
                        t(locale, "wsUvvNoChecksYet")
                      : eq.description || t(locale, "wsNoUvv")}
              </p>
              {eq.status === "active" && eq.uvv_interval_months && eq.uvv.defectOn && (
                <p className="mt-0.5 text-xs font-medium text-warning">
                  {tFormat(locale, "wsUvvDefectOpen", { date: formatDate(eq.uvv.defectOn, null, locale) })}
                </p>
              )}
            </div>
            <StatusBadge eq={eq} today={today} locale={locale} />
          </div>
          {(eq.purchased_on || eq.purchase_cost != null) && (
            <p className="mt-1 text-xs text-muted-foreground">
              {eq.purchased_on && `${t(locale, "wsPurchasedOn")} ${formatDate(eq.purchased_on, null, locale)}`}
              {eq.purchase_cost != null && ` · ${formatNumber(eq.purchase_cost, locale, 2)} €`}
              {eq.serial_number && ` · ${eq.serial_number}`}
            </p>
          )}

          {(eq.checks.length > 0 || (canEdit && eq.status === "active" && eq.uvv_interval_months)) && (
            <details className="group mt-2">
              <summary className="flex cursor-pointer list-none items-center gap-1 text-xs font-medium text-accent [&::-webkit-details-marker]:hidden">
                {t(locale, "wsChecksLog")} · {eq.liveCount}
                <span className="transition group-open:rotate-90">›</span>
              </summary>
              <div className="mt-2 space-y-2">
                {eq.checks.length > 0 && (
                  <ul className="divide-y divide-border text-sm">
                    {eq.checks.map((c) => (
                      <li key={c.id} className="flex flex-wrap items-center gap-2 py-1.5">
                        <span
                          className={`shrink-0 text-xs font-medium ${
                            c.voided ? "text-muted-foreground" : c.result === "passed" ? "text-success" : "text-warning"
                          }`}
                        >
                          {c.voided ? "×" : c.result === "passed" ? "✓" : "!"}
                        </span>
                        <span className="min-w-0 flex-1 text-xs text-muted-foreground">
                          <span className={c.voided ? "line-through" : undefined}>
                            {formatDate(c.checked_on, null, locale)} ·{" "}
                            {t(locale, c.result === "passed" ? "wsCheckPassed" : "wsCheckIssues")}
                            {c.authorName && ` · ${c.authorName}`}
                            {c.note && ` · ${c.note}`}
                          </span>
                          {c.voided && (
                            <span className="mt-0.5 block">
                              {tFormat(locale, "wsCheckVoidedInfo", {
                                date: formatDate(c.voided.on, null, locale),
                                reason: c.voided.reason,
                              })}
                              {c.voided.authorName && ` · ${c.voided.authorName}`}
                            </span>
                          )}
                        </span>
                        {/* Отмена — только живой проверки и только на действующем предмете:
                            на списанном нет и формы проверки (сначала «Вернуть»). */}
                        {canEdit && eq.status === "active" && !c.voided && <VoidCheckButton checkId={c.id} />}
                      </li>
                    ))}
                  </ul>
                )}
                {canEdit && eq.status === "active" && eq.uvv_interval_months && (
                  <EquipmentCheckForm equipmentId={eq.id} orgToday={today} />
                )}
              </div>
            </details>
          )}

          {/* Документы покупки — вне «Управления»: открыть инвойс может и тот, кто только смотрит.
              Прикладывать можно и к списанному: счёт на проданный подъёмник приходит позже. */}
          <EquipmentFiles equipmentId={eq.id} companyId={eq.company_id} files={eq.files} canEdit={canEdit} />

          {canEdit && (
            <details className="group mt-2">
              <summary className="flex cursor-pointer list-none items-center gap-1 text-xs font-medium text-muted-foreground [&::-webkit-details-marker]:hidden">
                {t(locale, "wsManage")}
                <span className="transition group-open:rotate-90">›</span>
              </summary>
              <div className="mt-2 space-y-2">
                <EquipmentForm equipment={eq} />
                <RetireEquipmentButton equipmentId={eq.id} retired={eq.status === "retired"} />
              </div>
            </details>
          )}
        </div>
      ))}
    </div>
  );
}
