import { redirect, notFound } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { AppIcon } from "@/components/ui/app-icon";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, hasModuleAccess, isAdmin, canEditModule, canWrite } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { formatDate, formatDateTime, formatTime, dateIn } from "@/lib/i18n/datetime";
import Link from "next/link";
import { InspectionForm } from "@/components/inspection/inspection-form";
import { DamageMarksEditor } from "@/components/fleet/van-damage-inspector";
import { getOpenVehicleDamageMarks } from "@/lib/fleet/damage-view";
import { getVehicleInspections } from "@/lib/inspection/query";
import { currentFxDue, formatDueMonth } from "@/lib/inspection/extinguisher";
import { isInspectionRound, nextInspectionDue } from "@/lib/inspection/calc";
import { todayIn } from "@/lib/i18n/datetime";
import { getVehicleOdometerState } from "@/lib/inspection/odometer";
import { loadOdometerPrefills } from "@/lib/telematics/odometer-prefill-server";
import { loadOdometerTraces } from "@/lib/fleet/odometer-trace-server";
import { OdometerTraceBadge } from "@/components/fleet/odometer-trace-badge";
import { OdometerJournal } from "@/components/inspection/odometer-journal";
import { InspectionVoid } from "@/components/inspection/inspection-void";
import {
  INSPECTION_EQUIPMENT,
  type InspectionEquipmentKey,
  type Vehicle,
} from "@/types/database";

const EQUIP_KEY: Record<InspectionEquipmentKey, string> = {
  driver_folder: "inspDriverFolder",
  cargo_net: "inspCargoNet",
  warning_triangle: "inspWarningTriangle",
  first_aid_kit: "inspFirstAidKit",
  hand_truck: "inspHandTruck",
  fire_extinguisher: "inspFireExtinguisher",
  safety_shoes: "inspSafetyShoes",
  safety_vest: "inspSafetyVest",
};

export default async function InspectionRecordPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "inspection") && !hasModuleAccess(session, "fleet")) {
    redirect(homePath(session));
  }
  const orgId = session.organization.id;
  const supabase = await createClient();

  // Запросы, от которых зависят другие, стартуют до волны и ждутся в ней же: ступенек нет.
  // Postgrest-запрос ленивый: каждое потребление шлёт запрос, поэтому превращаем в один промис.
  const vehicleQ = Promise.resolve(
    supabase.from("vehicles").select("*").eq("id", id).eq("organization_id", orgId).single(),
  );
  const historyQ = getVehicleInspections(orgId, id, session.organization.timezone);
  const [{ data: vehicle }, history, openMarks, odo, prefills, traces] = await Promise.all([
    vehicleQ,
    historyQ,
    // Открытые повреждения машины — та же схема кузова, что в замене авто.
    getOpenVehicleDamageMarks(orgId, id).catch(() => []),
    // Пробег — одной волной со всем остальным, не ступенькой: показание снимают в том
    // же проходе, что и обход, и ждать его отдельно значит задержать первый байт.
    getVehicleOdometerState(orgId, id, session.organization.timezone, session.organization),
    // Показание трекера — ради подстановки в пробег (нужен счётчик из карточки).
    vehicleQ.then(({ data }) =>
      data
        ? loadOdometerPrefills(session.organization!, [
            { id, currentOdometer: (data as Vehicle).current_odometer },
          ])
        : ({} as Awaited<ReturnType<typeof loadOdometerPrefills>>),
    ),
    // След источника пробега по обходам (ids — из истории).
    historyQ.then((rows) =>
      loadOdometerTraces(session.organization!, "inspection", rows.map((r) => r.id)),
    ),
  ]);
  if (!vehicle) notFound();
  const v = vehicle as Vehicle;
  const locale = resolveLocale(session.profile?.locale);
  const tz = session.organization.timezone;
  const canEditInspection = canEditModule(session, "inspection") || canEditModule(session, "fleet");
  // Аннулировать может тот, кого пускает update-политика 157: «Топливо» или «Автопарк».
  // Гард действия проверяет то же самое — кнопка, которая откажет, хуже её отсутствия.
  const canVoidReading = canEditModule(session, "fuel") || canEditModule(session, "fleet");
  // Подсказку из карточки предлагаем только там, где сравнивать не с чем: живое
  // показание уже есть — карточка лишь повторяет его же число.
  const suggestedOdometer =
    canEditInspection && !odo.last && v.current_odometer > 0 ? v.current_odometer : null;
  // Огнетушитель (211): текущий срок — по живым обходам (история уже новые сверху),
  // следующий плановый обход — от сегодняшнего: «истечёт раньше» подсвечивается в форме.
  const fxDue = currentFxDue(history.filter((h) => !h.voided_at));
  // В списке обходов — только обходы: перенос срока огнетушителя из связанной фирмы
  // (237) обходом не был, но срок выше читается и из него.
  const rounds = history.filter(isInspectionRound);
  const nextRound = nextInspectionDue(todayIn(tz), session.organization.inspection_interval_months ?? 2);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-extrabold tracking-wide">{v.plate_number}</h1>
        <p className="text-sm text-muted-foreground">
          {[v.make, v.model].filter(Boolean).join(" ")}
        </p>
      </div>

      {/* Пробег — ПЕРЕД формой: человек, подошедший к машине, должен увидеть прошлое
          показание и «за этот месяц ещё нет» до того, как начнёт набирать цифры. С
          21.09 отдельного «Обхода одометра» нет, и это единственное место, где
          показание видно вместе с тем, кто его внёс, и где неверное аннулируют. */}
      <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
        <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
          <p className="text-sm font-semibold">{t(locale, "odometer")}</p>
          {!odo.thisMonth && (
            <span className="rounded-full bg-warning/15 px-2 py-0.5 text-xs font-medium text-warning">
              {t(locale, "inspNoKmThisMonth")}
            </span>
          )}
        </div>
        <p className="text-xs text-muted-foreground tabular-nums">
          {odo.last
            ? `${t(locale, "odoRoundLast")}: ${odo.last.odometer.toLocaleString(locale)} km · ${formatDate(odo.last.recordedAt, tz, locale)}`
            : t(locale, "odoRoundNoLast")}
        </p>
        <OdometerJournal entries={odo.recent} canVoid={canVoidReading} tz={tz} />
      </section>

      {canEditInspection ? (
        <InspectionForm
          vehicleId={id}
          suggestedOdometer={suggestedOdometer}
          fxDue={fxDue}
          nextRound={nextRound}
          prefill={prefills[id]}
          currentOdometer={v.current_odometer}
          timezone={tz}
        />
      ) : (
        // Сюда ведёт и плашка огнетушителя: без формы человек решал, что функции нет
        // (QA 30.09). Называем причину и показываем текущий срок.
        <section className="space-y-1 rounded-2xl bg-card p-4 text-sm shadow-sm">
          <p className="text-muted-foreground">
            {t(locale, canWrite(session) ? "errNoRightsHere" : "billingReadOnlyBanner")}
          </p>
          {fxDue && (
            <p>
              {t(locale, "inspFireExtinguisher")} · {t(locale, "fxDueShort")} {formatDueMonth(fxDue)}
            </p>
          )}
        </section>
      )}

      {/* Повреждения в Auto Check-up (12.09): открытые отметки только для чтения,
          новые — тем же потоком, что в быстрой замене авто (свои подписи и отчёт),
          без третьего вида сессии. */}
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <div className="mb-3 flex items-center justify-between gap-2">
          <p className="text-sm font-semibold">{t(locale, "inspDamagesTitle")}</p>
          {canEditInspection && (
            <Link href={`/fleet/${id}/damage`} className="text-sm font-medium text-accent hover:underline">
              ＋ {t(locale, "inspAddDamage")}
            </Link>
          )}
        </div>
        {openMarks.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t(locale, "inspNoDamages")}</p>
        ) : (
          <DamageMarksEditor marks={openMarks} readonly plateNumber={v.plate_number} />
        )}
      </section>

      {/* Раздел показываем всегда: человек приходит сюда с вопросом «когда эту
          машину смотрели в последний раз», и у машины без проверок исчезал сам
          заголовок — ответ «ни разу» приходилось домысливать. */}
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-3 text-sm font-semibold">{t(locale, "inspectionHistory")}</p>
        {rounds.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t(locale, "inspectionNever")}</p>
        ) : (
          <ul className="space-y-2">
            {rounds.map((h) => {
              const present = INSPECTION_EQUIPMENT.filter((k) => h.equipment?.[k]).length;
              // Время показываем из created_at, но только если обход не внесён задним числом.
              const sameDay = dateIn(h.created_at, tz) === h.inspected_on;
              // Аннулированный по ошибке обход (M1, 27.09) виден с причиной, но
              // приглушён и срок не двигает.
              const voided = Boolean(h.voided_at);
              return (
                <li key={h.id}>
                  <details className={`group rounded-xl border border-border text-sm ${voided ? "opacity-60" : ""}`}>
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 p-3 [&::-webkit-details-marker]:hidden">
                      <span className={`min-w-0 font-medium ${voided ? "line-through" : ""}`}>
                        {formatDate(h.inspected_on, tz, locale)}
                        {sameDay && (
                          <span className="text-muted-foreground"> · {formatTime(h.created_at, tz, locale)}</span>
                        )}
                        {h.authorName ? (
                          <span className="font-normal text-muted-foreground"> · <AppIcon name="user" className="inline size-3 -translate-y-px" /> {h.authorName}</span>
                        ) : null}
                      </span>
                      <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                        {voided && <span className="font-medium text-danger">{t(locale, "fuelTxVoided")}</span>}
                        {/* Пробег с Check-up — сразу в строке истории, без раскрытия (09.10): его
                            сверяют чаще всего. Нет показания — «— km», видно, кто его пропустил. */}
                        <span className={h.odometer != null ? "font-medium tabular-nums text-foreground" : ""}>
                          {h.odometer != null ? `${h.odometer.toLocaleString(locale)} km` : "— km"}
                        </span>
                        <OdometerTraceBadge trace={traces.get(`inspection:${h.id}`)} />
                        {h.condition != null && <span>{h.condition}/10</span>}
                        <span>
                          ✓ {present}/{INSPECTION_EQUIPMENT.length}
                        </span>
                        <span aria-hidden className="transition-transform group-open:rotate-180">
                          ▾
                        </span>
                      </span>
                    </summary>
                    <div className="space-y-2 border-t border-border p-3 pt-2">
                      <ul className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                        {INSPECTION_EQUIPMENT.map((k) => {
                          const ok = !!h.equipment?.[k];
                          return (
                            <li key={k} className={ok ? "text-muted-foreground" : "font-medium text-danger"}>
                              {ok ? "✓" : "✗"} {t(locale, EQUIP_KEY[k])}
                              {k === "fire_extinguisher" && ok && h.fire_extinguisher_due
                                ? ` · ${t(locale, "fxDueShort")} ${formatDueMonth(h.fire_extinguisher_due)}`
                                : ""}
                            </li>
                          );
                        })}
                      </ul>
                      {/* Ответственный за машину В ДЕНЬ ОБХОДА — не тот, кто внёс
                          запись (он назван в заголовке строки), и не сегодняшний
                          водитель: спрашивать про отсутствующую аптечку будут
                          именно его. Подпись отдельная («Ответственный»), иначе два
                          имени в одной карточке неразличимы. */}
                      {h.driverName && (
                        <p className="text-xs text-muted-foreground">
                          <AppIcon name="user" className="inline size-3.5 -translate-y-px" />{" "}
                          {t(locale, "inspResponsible")}: {h.driverName}
                        </p>
                      )}
                      {h.notes && <p className="text-xs text-muted-foreground">💬 {h.notes}</p>}
                      <p className="text-[11px] text-muted-foreground/70">
                        {t(locale, "inspectionRecordedAt")}: {formatDateTime(h.created_at, tz, locale)}
                      </p>
                      {voided ? (
                        <p className="text-xs font-medium text-danger">
                          {t(locale, "fuelTxVoided")}
                          {h.voided_at ? ` ${formatDate(h.voided_at, tz, locale)}` : ""}
                          {h.void_reason ? `: ${h.void_reason}` : ""}
                        </p>
                      ) : (
                        canEditInspection && <InspectionVoid id={h.id} vehicleId={id} />
                      )}
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
