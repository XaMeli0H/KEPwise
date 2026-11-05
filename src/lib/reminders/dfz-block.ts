// Напоминания «Digitaler Fahrzeugschein» (283) — чистый расчёт, без базы.
//
// Ловим стыки, на которых копия DFZ теряется из виду: машину закрепили, а
// копию не выдали; ссылку отправили, а водитель не подтвердил; копия у того, кто
// на машине уже не ездит; QR-код вот-вот сгорит; машину списали, а оригинал
// живёт в приложении; человек ушёл, а копии у него. Все строки жёлтые и
// отключаемые: ни одна из них не штраф и не срок с последствиями (спек § 7).
//
// В день события (выдали, отозвали, отказались сегодня) `dfz-missing` и
// `dfz-stray` молчат: человек ещё в процессе, а не забыл. «Сегодня» — день в
// поясе фирмы (`todayIn`), не UTC.
import { currentCopies } from "@/lib/dfz/copies";
import { QR_DAYS, qrPhase } from "@/lib/dfz/qr";
import type { TerminationType, VehicleDfz, VehicleDfzEvent } from "@/types/database";
import type { Reminder, ReminderParam } from "./query";

export interface DfzReminderInput {
  /** Календарный день в поясе организации (`todayIn`), а не UTC. */
  today: string;
  dfz: Pick<VehicleDfz, "vehicle_id" | "state" | "qr_issued_on">[];
  /** Неотменённые copy_* фирмы (отменённые всё равно отбрасываются здесь). */
  events: VehicleDfzEvent[];
  vehicles: { id: string; plate_number: string; assigned_employee_id: string | null; is_archived: boolean }[];
  /**
   * Держатели копий и закреплённые водители. Кого нет (сотрудник локации, которую RLS не
   * отдала) — в строке «Сотрудник другой локации», а не пустое имя.
   */
  employees: {
    id: string;
    full_name: string;
    termination_type: TerminationType | null;
    employed_until: string | null;
    archived_at: string | null;
  }[];
}

function dayDiff(a: string, b: string): number {
  const n = (iso: string) => {
    const [y, m, d] = iso.split("-").map(Number);
    return Date.UTC(y, m - 1, d) / 86_400_000;
  };
  return n(a) - n(b);
}

const vehicleHref = (id: string) => `/fleet/${id}#veh-dfz`;
const OTHER_LOCATION = "dfzOtherLocationEmployee";
const employeeHref = (id: string) => `/employees/${id}#emp-dfz`;

export function dfzReminders(input: DfzReminderInput): Reminder[] {
  const { today } = input;
  const out: Reminder[] = [];
  const vehicles = new Map(input.vehicles.map((v) => [v.id, v]));
  const employees = new Map(input.employees.map((e) => [e.id, e]));
  /** Имя для подписи: известное — строкой, неизвестное — словом «Сотрудник другой локации». */
  const nameOf = (id: string): ReminderParam => employees.get(id)?.full_name || { key: OTHER_LOCATION };
  const isGone = (id: string) => {
    const e = employees.get(id);
    return !!e && (!!e.archived_at || (!!e.employed_until && e.employed_until < today));
  };

  const eventsByVehicle = new Map<string, VehicleDfzEvent[]>();
  for (const e of input.events) {
    if (e.voided_at) continue;
    const list = eventsByVehicle.get(e.vehicle_id) ?? [];
    list.push(e);
    eventsByVehicle.set(e.vehicle_id, list);
  }

  // Копии на руках по сотруднику — для `dfz-dismissed`: машина, пара уже в stray?
  const holdings = new Map<string, { vehicleId: string; assignedToHim: boolean; stray: boolean }[]>();

  for (const d of input.dfz) {
    const v = vehicles.get(d.vehicle_id);
    if (!v) continue;
    const evs = eventsByVehicle.get(v.id) ?? [];
    const copies = currentCopies(evs);
    const onHand = copies.filter((c) => c.status !== "waived");
    const eventToday = (employeeId: string) =>
      evs.some((e) => e.employee_id === employeeId && e.kind.startsWith("copy_") && e.occurred_on === today);
    const base = { category: "dfz" as const, title: v.plate_number, detail: "", href: vehicleHref(v.id), severity: "yellow" as const, actionRequired: false };

    // Архив — первым и одной строкой: оригинал удалить из приложения, копии
    // уйдут вместе с ним. Ни stray, ни missing, ни увольнения по такой машине.
    if (v.is_archived) {
      if (d.state === "qr_issued") {
        // Оригинала в приложении ещё нет — удалять нечего: QR отмечают неиспользованным.
        out.push({ ...base, key: `dfz-archived-${v.id}`, detailKey: "remDfzArchivedQr" });
      } else if (d.state === "active") {
        const known = onHand.map((c) => employees.get(c.employeeId)?.full_name).filter((n): n is string => !!n);
        const names: ReminderParam = known.length
          ? known.join(", ")
          : onHand.length
            ? { key: OTHER_LOCATION }
            : "—";
        out.push({
          ...base,
          key: `dfz-archived-${v.id}`,
          detailKey: "remDfzArchived",
          detailParams: { names },
        });
      }
      continue;
    }

    if (d.state === "qr_issued" && d.qr_issued_on) {
      const phase = qrPhase(d.qr_issued_on, today);
      if (phase === "expiring") {
        const days = QR_DAYS - dayDiff(today, d.qr_issued_on);
        out.push({
          ...base,
          // Дата QR в ключе: новый QR-код — новая строка (скрытая старая не прячет новую).
          key: `dfz-qr-${v.id}-${d.qr_issued_on}`,
          detailKey: "remDfzQrExpiring",
          detailParams: { days, dayWord: { plural: days, formsKey: "dfzDayForms" } },
          daysUntil: days,
        });
      } else if (phase === "expired") {
        out.push({ ...base, key: `dfz-qr-${v.id}-${d.qr_issued_on}`, detailKey: "remDfzQrExpired", daysUntil: 0 });
      }
    }

    const assigned = v.assigned_employee_id;
    // Закреплённый ушёл (последний день прошёл / архив) — копию ему не выдают: ждёт акт возврата.
    if (d.state === "active" && assigned && !isGone(assigned) && !copies.some((c) => c.employeeId === assigned) && !eventToday(assigned)) {
      out.push({
        ...base,
        key: `dfz-missing-${v.id}-${assigned}`,
        detailKey: "remDfzMissing",
        detailParams: { plate: v.plate_number },
      });
    }

    for (const c of onHand) {
      const emp = c.employeeId;
      if (c.status === "pending" && today > c.since) {
        out.push({
          ...base,
          key: `dfz-unconfirmed-${v.id}-${emp}`,
          detailKey: "remDfzUnconfirmed",
          detailParams: { name: nameOf(emp) },
        });
      }
      const notAssigned = emp !== assigned;
      const stray = notAssigned && (!c.reliefUntil || c.reliefUntil < today) && !eventToday(emp);
      if (stray) {
        out.push({
          ...base,
          key: `dfz-stray-${v.id}-${emp}`,
          detailKey: isGone(emp) ? "remDfzStrayDismissed" : "remDfzStray",
          detailParams: { name: nameOf(emp) },
        });
      }
      const list = holdings.get(emp) ?? [];
      list.push({ vehicleId: v.id, assignedToHim: !notAssigned, stray });
      holdings.set(emp, list);
    }
  }

  // Ушедший с копиями. Машина всё ещё за ним — случай ждёт акта возврата
  // (`dismissal-vehicle`), второй строки не нужно. Пара уже в `dfz-stray` (с
  // пометкой «уволен») — не считаем её второй раз.
  for (const [emp, list] of holdings) {
    if (!isGone(emp) || list.some((h) => h.assignedToHim)) continue;
    const count = list.filter((h) => !h.stray).length;
    if (count === 0) continue;
    const name = employees.get(emp)?.full_name;
    out.push({
      key: `dfz-dismissed-${emp}`,
      category: "dfz",
      title: name ?? "",
      ...(name ? {} : { titleKey: OTHER_LOCATION }),
      detail: "",
      detailKey: "remDfzDismissed",
      detailParams: { count },
      href: employeeHref(emp),
      severity: "yellow",
      actionRequired: false,
    });
  }

  return out;
}
