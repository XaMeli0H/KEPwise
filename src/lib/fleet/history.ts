// Единый таймлайн истории одной машины: назначения водителей, смены статуса
// (ТО/ремонт/поломка), обходы, повреждения, ремонты, пробег — с автором каждого
// действия. Источник для «кто был за рулём в дату X» (для пересылки штрафов)
// и общей картины по авто.
import { isFuelEntryTag } from "@/lib/fuel/month-point";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { dateIn, formatNumber } from "@/lib/i18n/datetime";
import { fineStatus, type FineStatusInput } from "@/lib/incidents/fine-status";
import { FINE_KIND_KEY, FINE_STATUS_KEY } from "@/lib/incidents/fine-labels";
import { accidentStatus, type AccidentStatusInput } from "@/lib/incidents/accident-status";
import { ACCIDENT_FAULT_KEY, ACCIDENT_STATUS_KEY } from "@/lib/incidents/accident-labels";
import type { FineKind, VehicleDfzEvent } from "@/types/database";
import { dfzHistoryEvents } from "@/lib/fleet/dfz-history";
import { getDriversMovedAway, getMoveHistory } from "@/lib/locations/move-history";
import { authorNames } from "@/lib/auth/authors";
import { actKmText, loadActOdometerState, type ActOdometerFix } from "@/lib/fleet/act-odometer";
import { loadVehicleOdometerTraces } from "@/lib/fleet/odometer-trace-server";
import { findPointTrace, recordTrace } from "@/lib/fleet/odometer-trace-match";
import type { TraceSource } from "@/lib/telematics/odometer-prefill";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { transferEventText } from "@/lib/linked/logic";
import { getVehicleRepairHistory, type VehicleRepairHistoryRow } from "@/lib/maintenance/query";
import { REPAIR_STAGE_KEY } from "@/lib/workshop/labels";
import type { AppIconName } from "@/components/ui/app-icon";

/** Id актов в одном `.in()` снимков отчёта — как в `act-odometer.ts`. */
const HANDOVER_IDS_PER_REQUEST = 100;

const STATUS_KEY: Record<string, string> = {
  active: "active",
  at_base: "atBase",
  in_maintenance: "inMaintenance",
  out_of_service: "outOfService",
  reserved: "reserved",
};

export type VehicleHistoryEvent = {
  sort: string; // ISO для сортировки (desc)
  date: string; // YYYY-MM-DD для показа
  icon: AppIconName;
  /** Цвет значка: выдача — зелёный, возврат — красный (23.10); без тона — серый, как у всех. */
  tone?: "success" | "danger";
  title: string;
  detail: string;
  /** Кто выполнил действие (profiles.full_name) — рендерится с иконкой user. */
  author?: string;
  /** Ссылка на печатный акт/отчёт (повреждения, передача, ремонт) — открывается в новой вкладке. */
  reportUrl?: string;
  /** Подпись значка акта для читалки экрана; нет — «акт передачи» (большинство актов в ленте). */
  reportLabel?: string;
  /** Переход внутри приложения (ремонт → Веркштат): только тем, у кого есть право на раздел. */
  href?: string;
  /**
   * Откуда число пробега: «с трекера» / «вручную (трекер: N км)» (266). Есть у точек журнала
   * и актов, у которых нашёлся след; старая запись и телематика — без поля.
   * Рисует `OdometerTraceBadge` — тем же ключом, что журнал пробега и карточки процессов.
   */
  trace?: TraceSource;
  /** Акт передачи за этой строкой (23.10: блок «Передачи» слит в историю) — ключ карандаша исправления. */
  handoverId?: string;
  /** У акта есть живая точка журнала пробега — админ может исправить опечатку (221). */
  odometerCorrectable?: boolean;
};

export type VehicleHistory = {
  vehicle: {
    id: string;
    plate_number: string;
    make: string;
    model: string;
  };
  currentDriver: string | null;
  events: VehicleHistoryEvent[];
};

/**
 * День события в поясе ФИРМЫ (L1, 27.09): `slice(0, 10)` — это UTC, и событие,
 * записанное в 00:30 по Берлину, стояло в ленте вчерашним днём.
 */
const day = (iso: string, tz?: string | null) => (iso ? dateIn(iso, tz) : "");

export type AssignmentRow = {
  employee_id: string | null;
  assigned_at: string;
  released_at: string | null;
  assigned_by: string | null;
  start_known: boolean | null;
  end_known: boolean | null;
};

/**
 * Строки истории по записям закрепления. Запись, перенесённая миграцией 150 из
 * «текущего водителя» (start_known = false), честно пишет «начало не записано» вместо
 * даты вставки — это дата миграции, а не дата, когда водитель сел за руль. Так же
 * строка, закрытая чисткой 150 без записи о переезде (end_known = false), пишет
 * «конец не записан» вместо даты закрытия.
 */
export function assignmentEvents(
  rows: AssignmentRow[],
  nameById: Map<string, string>,
  authorOf: (userId: unknown) => string | undefined,
  locale: Locale,
  tz?: string | null,
): VehicleHistoryEvent[] {
  return rows.map((a) => {
    const name = nameById.get(a.employee_id as string) ?? "—";
    const from = a.start_known === false ? t(locale, "rptStartNotRecorded") : day(a.assigned_at, tz);
    const to = a.released_at
      ? a.end_known === false ? t(locale, "rptEndNotRecorded") : day(a.released_at, tz)
      : t(locale, "historyNow");
    return {
      sort: a.assigned_at,
      date: from,
      icon: "user",
      // Кратко называем действие: из одного имени не ясно, что это смена водителя.
      title: `${t(locale, "historyDriverChange")}: ${name}`,
      detail: `${from} → ${to}`,
      author: authorOf(a.assigned_by),
    };
  });
}

/**
 * Ремонты в ленте машины: дата, суть, этап (спек 2026-10-11 § 3.3). Строку видят все, у кого
 * есть история; ссылка в Веркштат — только с правом на мастерскую (иначе она увела бы на главную).
 * Записанная работа (kind = recorded) помечена.
 */
export function repairHistoryEvents(
  rows: VehicleRepairHistoryRow[] | null,
  locale: Locale,
  workshopView: boolean,
): VehicleHistoryEvent[] {
  // null = чтение не удалось. Не «ремонтов нет»: в ленте стоит строка-пометка, причина — в логе.
  if (rows === null) {
    return [
      {
        sort: "9999-12-31",
        date: "",
        icon: "warn",
        title: t(locale, "repairHistoryLoadFailed"),
        detail: "",
      },
    ];
  }
  return rows.map((r) => ({
    sort: r.occurredOn,
    date: r.occurredOn,
    icon: "wrench",
    title: r.description ? `${t(locale, "maintenance")}: ${r.description}` : t(locale, "maintenance"),
    detail: [
      t(locale, REPAIR_STAGE_KEY[r.status] ?? "repairStageNew"),
      r.kind === "recorded" ? t(locale, "repairKindRecorded") : "",
    ]
      .filter(Boolean)
      .join(" · "),
    href: workshopView ? `/workshop/repairs/${r.id}` : undefined,
    // Завершённый ремонт — документ, как акт передачи: печатный акт в новой вкладке.
    reportUrl: workshopView && r.status === "done" ? `/workshop/repairs/${r.id}/report` : undefined,
    reportLabel: t(locale, "repairActOpen"),
  }));
}

/** Вложение сотрудника по ключу: PostgREST типизирует как массив, приезжает объект. */
type DriverEmbed = { full_name: string | null } | { full_name: string | null }[] | null;

export type VehicleHistoryFine = FineStatusInput & {
  id: string;
  occurred_at: string;
  kind: FineKind;
  amount: number | null;
  case_number: string;
  is_history: boolean;
  driver?: DriverEmbed;
};

export type VehicleHistoryAccident = AccidentStatusInput & {
  id: string;
  occurred_at: string;
  fault: string;
  driver?: DriverEmbed;
};

/**
 * Кто нарушил (владелец 26.10): привязанный сотрудник, а без него — имя из письма.
 * «Не установлен, платит фирма» (driver_unresolved) — не водитель: там в driver_name
 * стоит название фирмы. Без права на сотрудников вложение пустое — тогда имя из письма.
 */
export function incidentDriverName(
  r: { driver?: DriverEmbed; driver_name?: string; driver_unresolved?: boolean },
): string {
  const d = Array.isArray(r.driver) ? r.driver[0] : r.driver;
  if (d?.full_name) return d.full_name;
  if (r.driver_unresolved) return "";
  return (r.driver_name ?? "").trim();
}

/**
 * Штрафы и ДТП машины — строками той же ленты (владелец 26.10, как у сотрудника с
 * 20.09). Чистая функция: строки грузит карточка машины под правом «ДТП и штрафы»
 * (у кого права нет — строк нет вовсе, а не «ноль»), лента сама их не ищет. Сумм
 * второй стороны и места здесь нет — их место в карточке дела, ссылка рядом.
 */
export function incidentHistoryEvents(
  fines: VehicleHistoryFine[],
  accidents: VehicleHistoryAccident[],
  locale: Locale,
  tz?: string | null,
): VehicleHistoryEvent[] {
  const events: VehicleHistoryEvent[] = [];
  for (const f of fines) {
    const amount = f.amount != null ? `${formatNumber(f.amount, locale, 2)} €` : "";
    events.push({
      sort: f.occurred_at,
      date: day(f.occurred_at, tz),
      icon: "euro",
      title: tFormat(locale, "empHistFine", { kind: t(locale, FINE_KIND_KEY[f.kind]) }),
      detail: [
        incidentDriverName(f),
        amount,
        f.case_number ?? "",
        t(locale, FINE_STATUS_KEY[fineStatus(f)]),
        f.is_history ? t(locale, "fineChipHistory") : "",
      ]
        .filter(Boolean)
        .join(" · "),
      href: `/incidents/fines/${f.id}`,
    });
  }
  for (const a of accidents) {
    events.push({
      sort: a.occurred_at,
      date: day(a.occurred_at, tz),
      icon: "crash",
      title: tFormat(locale, "empHistAccident", { fault: t(locale, ACCIDENT_FAULT_KEY[a.fault as keyof typeof ACCIDENT_FAULT_KEY]) }),
      detail: [incidentDriverName(a), t(locale, ACCIDENT_STATUS_KEY[accidentStatus(a)])].filter(Boolean).join(" · "),
      href: `/incidents/accidents/${a.id}`,
    });
  }
  return events;
}

export async function getVehicleHistory(
  /**
   * Организация сессии. `parent_id` нужен следам пробега (266): их читает служебный ключ по
   * всей компании, как и журнал машины, переехавшей между локациями.
   */
  org: { id: string; parent_id?: string | null },
  vehicleId: string,
  locale: Locale,
  /** Пояс организации — им режутся дни событий. */
  tz?: string | null,
  /**
   * Есть ли у зрителя право на мастерскую (ссылка на ремонт). Можно передать обещание: карточка
   * считает право в той же волне, что и историю, и ждать его до запуска истории нечем.
   */
  workshopView: boolean | Promise<boolean> = false,
): Promise<VehicleHistory | null> {
  const supabase = await createClient();
  const orgId = org.id;

  const { data: vehicle } = await supabase
    .from("vehicles")
    .select("id, plate_number, make, model, assigned_employee_id")
    .eq("id", vehicleId)
    .eq("organization_id", orgId)
    .single();
  if (!vehicle) return null;

  const [assignments, statusEvents, inspections, damages, repairs, odo, telematicsLast, employees, handovers, dfzRows, canOpenWorkshop, traces] = await Promise.all([
    supabase
      .from("vehicle_assignments")
      .select("employee_id, assigned_at, released_at, assigned_by, start_known, end_known")
      .eq("vehicle_id", vehicleId)
      .eq("organization_id", orgId)
      .order("assigned_at", { ascending: false }),
    // Растущие журналы машины — страницами и в порядке (M9, 27.09): за тысячей строк
    // PostgREST молча обрезал бы ленту, выглядя целой.
    readAll((from, to) =>
      supabase
        .from("vehicle_status_events")
        .select("new_status, event_type, comment, created_at, actor_id")
        .eq("vehicle_id", vehicleId)
        .eq("organization_id", orgId)
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, to),
    ),
    // Аннулированный по ошибке обход (191) в ленте не показываем — как и точку одометра.
    // Перенос срока огнетушителя из связанной фирмы (237, origin = 'transfer') — не обход.
    readAll((from, to) =>
      supabase
        .from("vehicle_inspections")
        .select("inspected_on, condition, notes, inspected_by")
        .eq("vehicle_id", vehicleId)
        .eq("organization_id", orgId)
        .is("voided_at", null)
        .eq("origin", "inspection")
        .order("inspected_on", { ascending: false })
        .order("id")
        .range(from, to),
    ),
    supabase
      .from("vehicle_damage_inspections")
      .select("created_at, submitted_at, created_by, culprit_employee_id, origin, marks:vehicle_damage_marks(id)")
      .eq("vehicle_id", vehicleId)
      .eq("organization_id", orgId)
      .eq("status", "submitted"),
    // Ремонты — функцией базы (248): таблицу `repairs` человек с одним «Автопарком» не читает,
    // а строку в истории видят все. Без права функция отдаёт пустой список, не ошибку.
    getVehicleRepairHistory(vehicleId).catch((e) => {
      // Сбой чтения не роняет карточку; лента получает пометку «Ремонты не загрузились».
      console.error("[vehicle history] repairs:", e instanceof Error ? e.message : e);
      return null;
    }),
    // Аннулированное показание (157) в ленте не показываем: человек аннулировал именно
    // опечатку, и оставить её рядом с верной значит снова заставить гадать, какая из двух.
    //
    // Точки телематики (ночной синк, по одной-две в сутки) в ленту по одной НЕ идут
    // (M9, 27.09): за год это сотни строк «Пробег: … km», за которыми не видно ни
    // передач, ни поломок. Вместо них — одна строка с последним показанием прибора.
    readAll((from, to) =>
      supabase
        .from("vehicle_odometer_entries")
        .select("id, odometer, comment, recorded_at, recorded_by, source, handover_id")
        .eq("vehicle_id", vehicleId)
        .eq("organization_id", orgId)
        .is("voided_at", null)
        .neq("source", "telematics")
        .order("recorded_at", { ascending: false })
        .order("id")
        .range(from, to),
    ),
    supabase
      .from("vehicle_odometer_entries")
      .select("odometer, recorded_at")
      .eq("vehicle_id", vehicleId)
      .eq("organization_id", orgId)
      .is("voided_at", null)
      .eq("source", "telematics")
      .order("recorded_at", { ascending: false })
      .limit(1),
    supabase.from("employees").select("id, full_name").eq("organization_id", orgId),
    // Передачи копятся годами (ежедневная смена водителя — сотни в год): страницами.
    readAll((from, to) =>
      supabase
        .from("vehicle_handovers")
        .select("id, from_employee_id, to_employee_id, odometer_km, submitted_at, created_by")
        .eq("vehicle_id", vehicleId)
        .eq("organization_id", orgId)
        .eq("status", "submitted")
        .order("submitted_at", { ascending: false })
        .order("id")
        .range(from, to),
    ),
    // Журнал Digitaler Fahrzeugschein (283): растёт с каждой копией — страницами. Отменённые
    // остаются в ленте с пометкой (append-only).
    readAll<VehicleDfzEvent>((from, to) =>
      supabase
        .from("vehicle_dfz_events")
        .select("*")
        .eq("vehicle_id", vehicleId)
        .eq("organization_id", orgId)
        .order("occurred_on")
        .order("created_at")
        .order("id")
        .range(from, to),
    ),
    Promise.resolve(workshopView),
    // Следы «откуда число» (266) всей машины — в той же волне, что и журнал: точки Check-up и
    // ремонта сопоставляются с ними по времени (`findPointTrace`), акты — по id.
    loadVehicleOdometerTraces(org, vehicleId),
  ]);

  const nameById = new Map(
    (employees.data ?? []).map((e) => [e.id as string, e.full_name as string]),
  );
  // Ссылка на отчёт показывается только если снапшот реально сохранён
  // (см. storeReportSnapshotForAll в vehicle-handover-actions.ts — заливка
  // может не удаться, и тогда маршрут .../handover-report/[reportId] отдаст
  // 404; без этой проверки история молча ссылалась бы в никуда).
  const handoverIds = (handovers.data ?? []).map((h) => h.id as string);
  const reportedHandoverIds = new Set<string>();
  // Исправленный пробег акта (221) — той же волной, что и снимки отчётов.
  let actFixes = new Map<string, ActOdometerFix>();
  let actCorrectable = new Set<string>();
  if (handoverIds.length) {
    // Снимки — кусками по 100 id: `.in()` по тысяче актов не влезает в URL, а ответ —
    // в тысячу строк PostgREST (снимков на акт бывает несколько).
    const chunks: string[][] = [];
    for (let i = 0; i < handoverIds.length; i += HANDOVER_IDS_PER_REQUEST) {
      chunks.push(handoverIds.slice(i, i + HANDOVER_IDS_PER_REQUEST));
    }
    const [hashPages, fixes] = await Promise.all([
      Promise.all(
        chunks.map((chunk) =>
          readAll<{ handover_id: string }>((from, to) =>
            supabase
              .from("vehicle_handover_report_hashes")
              .select("handover_id")
              .eq("organization_id", orgId)
              .in("handover_id", chunk)
              .order("handover_id")
              .range(from, to),
          ),
        ),
      ),
      loadActOdometerState(supabase, orgId, handoverIds),
    ]);
    for (const page of hashPages) for (const r of page.data) reportedHandoverIds.add(r.handover_id);
    actFixes = fixes.fixes;
    actCorrectable = fixes.correctable;
  }
  // Автор действия (auth.users → profiles) — одним запросом для всех типов событий.
  const authors = await authorNames(supabase, [
    ...(assignments.data ?? []).map((a) => a.assigned_by as string | null),
    ...(statusEvents.data ?? []).map((s) => s.actor_id as string | null),
    ...(inspections.data ?? []).map((i) => i.inspected_by as string | null),
    ...(damages.data ?? []).map((d) => d.created_by as string | null),
    ...(odo.data ?? []).map((o) => o.recorded_by as string | null),
    ...(handovers.data ?? []).map((h) => h.created_by as string | null),
    ...(dfzRows.data ?? []).map((d) => d.recorded_by),
  ]);
  const authorOf = (userId: unknown): string | undefined =>
    authors.get((userId as string) ?? "") || undefined;
  const events: VehicleHistoryEvent[] = [];

  // Назначения водителей — периоды (для «кто был за рулём в дату X»). После миграции 150
  // у каждой машины с водителем есть открытая запись закрепления, поэтому отдельной
  // строки «текущий водитель» больше нет — иначе водитель показывался бы дважды.
  events.push(...assignmentEvents(assignments.data ?? [], nameById, authorOf, locale, tz));

  // Переезд между локациями (23.09): лежит в audit_log с самого начала, но до сих
  // пор был виден только в досье PDF. «Почему сменился номер в парке» — вопрос,
  // который задают именно здесь.
  for (const m of await getMoveHistory(orgId, "vehicle", vehicleId, locale)) {
    events.push({
      sort: m.at,
      date: day(m.at, tz),
      icon: "truck",
      title: t(locale, "historyMovedLocation"),
      detail: [m.fromName ? `← ${m.fromName}` : "", m.detail].filter(Boolean).join(" · "),
    });
  }
  // Перевод водителя до 291 снимал машину без акта (№523): строка объясняет разрыв между
  // двумя «Смена водителя».
  for (const m of await getDriversMovedAway(
    orgId,
    assignments.data ?? [],
    (handovers.data ?? []) as { from_employee_id: string | null; submitted_at: string | null }[],
  )) {
    events.push({
      sort: m.at,
      date: day(m.at, tz),
      icon: "truck",
      title: tFormat(locale, "historyDriverMovedAway", {
        name: nameById.get(m.employeeId) ?? "—",
        location: m.toName ?? "—",
      }),
      detail: "",
    });
  }
  const currentDriver = vehicle.assigned_employee_id
    ? nameById.get(vehicle.assigned_employee_id as string) ?? null
    : null;

  for (const s of statusEvents.data ?? []) {
    const et = s.event_type as string;
    const reasonKey =
      et === "breakdown"
        ? "reasonBreakdown"
        : et === "accident"
          ? "reasonAccident"
          : et === "scheduled"
            ? "reasonScheduled"
            : // Причины ремонта 263: событие статуса несёт причину ремонта как есть.
              et === "maintenance"
              ? "repairCauseMaintenance"
              : et === "wear"
                ? "repairCauseWear"
                : null;
    const icon: AppIconName =
      et === "breakdown" ? "warn" : et === "accident" ? "car" : et === "scheduled" || et === "maintenance" || et === "wear" ? "wrench" : "car";
    const statusLabel = t(locale, STATUS_KEY[s.new_status as string] ?? "outOfService");
    // Передача в связанную фирму (237): «Передана в фирму «Б»» / «Принята из фирмы «А»»
    // вместо голого «Не на ходу» — название другой фирмы лежит в comment.
    const transferTitle = transferEventText(et, s.comment as string | null, (k, p) => tFormat(locale, k, p));
    if (transferTitle) {
      events.push({
        sort: s.created_at as string,
        date: day(s.created_at as string, tz),
        icon: "swap",
        title: transferTitle,
        detail: "",
        author: authorOf(s.actor_id),
      });
      continue;
    }
    const title = reasonKey ? t(locale, reasonKey) : statusLabel;
    // Системные события (архивация) пишут в comment служебную строку на английском
    // («Vehicle archived») — её не показываем; статус уже локализован в title.
    // Пользовательский comment (поломка/авария) остаётся.
    const showComment = et !== "archived";
    const detail = [reasonKey ? `→ ${statusLabel}` : "", showComment ? (s.comment as string) || "" : ""]
      .filter(Boolean)
      .join(" · ");
    events.push({
      sort: s.created_at as string,
      date: day(s.created_at as string, tz),
      icon,
      title,
      detail,
      author: authorOf(s.actor_id),
    });
  }

  for (const ins of inspections.data ?? []) {
    const cond = ins.condition != null ? `${ins.condition}/10` : "";
    events.push({
      sort: ins.inspected_on as string,
      date: ins.inspected_on as string,
      icon: "inspection",
      title: t(locale, "walkaround"),
      detail: [cond, ins.notes as string].filter(Boolean).join(" · "),
      author: authorOf(ins.inspected_by),
    });
  }

  // Осмотры повреждений (только зафиксированные): сколько меток, виновник, кто оформил.
  for (const d of damages.data ?? []) {
    const at = (d.submitted_at as string | null) ?? (d.created_at as string);
    const culprit = d.culprit_employee_id ? nameById.get(d.culprit_employee_id as string) : null;
    events.push({
      sort: at,
      date: day(at, tz),
      icon: "warn",
      // Снимок открытых отметок, перенесённый передачей из связанной фирмы (237), — не
      // осмотр: подписан иначе, чтобы «осмотр без подписей» не читался как незаконченный.
      title: t(locale, d.origin === "transfer" ? "lnkDmgCarriedUnknown" : "damageInspection"),
      detail: [
        tFormat(locale, "historyDamageCount", { count: (d.marks as { id: string }[] | null)?.length ?? 0 }),
        culprit ?? "",
      ]
        .filter(Boolean)
        .join(" · "),
      author: authorOf(d.created_by),
    });
  }

  events.push(...repairHistoryEvents(repairs, locale, canOpenWorkshop));

  for (const o of odo.data ?? []) {
    events.push({
      sort: o.recorded_at as string,
      date: day(o.recorded_at as string, tz),
      icon: "gauge",
      title: `${t(locale, "odometer")}: ${o.odometer} km`,
      // Метка месячной строки топлива (`fuel-entry:<id>`) — служебная связь, не текст
      // человека: по ней правка строки находит свою точку. В ленте её не показываем.
      detail: isFuelEntryTag(o.comment as string) ? "" : (o.comment as string) || "",
      author: authorOf(o.recorded_by),
      // Пометка «с трекера» и у точек Check-up и ремонта (18.10): их след лежит под id
      // осмотра/ремонта, а не точки, и находится по времени, числу и автору.
      trace: findPointTrace(
        {
          id: o.id as string,
          source: o.source as string,
          odometer: o.odometer as number,
          recordedAt: o.recorded_at as string,
          recordedBy: (o.recorded_by as string | null) ?? null,
          handoverId: (o.handover_id as string | null) ?? null,
        },
        traces,
      ),
    });
  }

  const lastTelematics = (telematicsLast.data ?? [])[0] as { odometer: number; recorded_at: string } | undefined;
  if (lastTelematics) {
    events.push({
      sort: lastTelematics.recorded_at,
      date: day(lastTelematics.recorded_at, tz),
      icon: "gauge",
      title: `${t(locale, "odometer")}: ${lastTelematics.odometer} km`,
      detail: t(locale, "historyTelematicsLatest"),
    });
  }

  for (const h of handovers.data ?? []) {
    const base = t(locale, "replaceReturnToBase");
    const fromName = h.from_employee_id ? (nameById.get(h.from_employee_id as string) ?? "—") : base;
    const toName = h.to_employee_id ? (nameById.get(h.to_employee_id as string) ?? "—") : base;
    const at = h.submitted_at as string;
    events.push({
      sort: at,
      date: day(at, tz),
      // Направление значком (23.10): выдана водителю — стрелка вправо, вернулась в депо — влево.
      icon: h.to_employee_id ? "arrowRight" : "arrowLeft",
      tone: h.to_employee_id ? "success" : "danger",
      title: t(locale, h.to_employee_id ? "handoverWasIssued" : "handoverWasReturned"),
      // Акт с опечаткой в пробеге: «подписанное → верное» и причина (221). Сам акт и его
      // PDF не меняются, иначе подписи стояли бы под числом, которого не подписывали.
      detail: (() => {
        const fix = actFixes.get(h.id as string);
        const km = `${fromName} → ${toName} · ${actKmText(h.odometer_km as number, fix, String)} km`;
        if (!fix) return km;
        return `${km} · ${t(locale, "odoActFixed")}${fix.reason ? `: ${fix.reason}` : ""}`;
      })(),
      author: authorOf(h.created_by),
      reportUrl: reportedHandoverIds.has(h.id as string)
        ? `/fleet/${vehicleId}/handover-report/${h.id as string}`
        : undefined,
      // След акта — под его id, как в карточке акта и его отчёте.
      trace: recordTrace(traces, "handover", h.id as string),
      handoverId: h.id as string,
      odometerCorrectable: actCorrectable.has(h.id as string),
    });
  }

  // Digitaler Fahrzeugschein: одна строка ленты на строку журнала, порядок сохранён — автор по индексу.
  const dfzList = dfzRows.data ?? [];
  dfzHistoryEvents(dfzList, nameById, locale, tz).forEach((ev, i) =>
    events.push({ ...ev, author: authorOf(dfzList[i].recorded_by) }),
  );

  events.sort((a, b) => (b.sort ?? "").localeCompare(a.sort ?? ""));

  return {
    vehicle: {
      id: vehicle.id as string,
      plate_number: vehicle.plate_number as string,
      make: vehicle.make as string,
      model: vehicle.model as string,
    },
    currentDriver,
    events,
  };
}
