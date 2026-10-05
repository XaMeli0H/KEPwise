// «Сроки на 90 дней» — чистая часть шкалы автопарка (ПК 05.10, задача 7).
// Свои даты и своё окно: сегодня … последний день второго следующего месяца (три
// календарных столбца шкалы; «90 дней» — только название). Окна ленты напоминаний
// (60 дней на окончание полиса, 30 на расторжение) оставили бы третий месяц пустым.
// Без I/O: «сегодня» приходит снаружи (todayIn организации).
import { noticeDeadline, type PolicyDeadlineInput } from "@/lib/insurance/deadlines";
import { currentVehicleDocs } from "@/lib/fleet/current-docs";
import { SERVICE_DOC_TYPES } from "@/lib/fleet/service-doc-types";

export type DeadlineKind =
  | "hu"
  | "registration"
  | "insuranceDoc"
  | "leasing"
  | "warranty"
  | "maintenancePackage"
  | "policyEnd"
  | "policyNotice"
  | "extinguisher";

export type DeadlineItem = {
  date: string;
  kind: DeadlineKind;
  /** null — полис фирмы или всего парка: машины нет. */
  vehicleId: string | null;
  plate: string | null;
  /** Подпись полиса без машины (страховщик или вид); у остальных нет. */
  label?: string;
  overdue: boolean;
};

/** Полис в объёме ленты плюс то, что нужно шкале: чей он и как подписать. */
export type DeadlinePolicyInput = PolicyDeadlineInput & {
  vehicle_id?: string | null;
  kind?: string;
  insurer?: string | null;
};

// UVV и обходы сюда не входят намеренно (UVV ведётся у оборудования мастерской, обход —
// раз в месяц у каждой машины). 'accounting_control' и 'other' — не сроки допуска.
const DOC_KIND: Record<string, DeadlineKind> = {
  tuv_hu: "hu",
  registration: "registration",
  insurance: "insuranceDoc",
  leasing: "leasing",
  warranty: "warranty",
  maintenance_package: "maintenancePackage",
};

/**
 * Последний день окна: конец месяца через два после текущего. Шкала — три
 * календарных месяца, и срок 2 января не должен попасть под «декабрь».
 * Календарь через UTC: «сегодня» приходит уже в поясе организации.
 */
export function windowEnd(today: string): string {
  const y = Number(today.slice(0, 4));
  const m0 = Number(today.slice(5, 7)) - 1;
  // День 0 четвёртого месяца = последний день третьего (високосный февраль учтён).
  return new Date(Date.UTC(y, m0 + 3, 0)).toISOString().slice(0, 10);
}

export function deadlineItems(input: {
  docs: { vehicle_id: string; doc_type: string; expires_on: string | null }[];
  policies: DeadlinePolicyInput[] | null;
  fx: Map<string, string>;
  plates: Map<string, string>;
  today: string;
}): { items: DeadlineItem[]; policiesHidden: boolean } {
  const { today, plates } = input;
  const end = windowEnd(today);
  const items: DeadlineItem[] = [];
  const inWindow = (d: string) => d >= today && d <= end;

  // Сначала действующий срок типа (продление — новая строка), потом окно: иначе
  // старая строка продлённого HU горела бы «просрочено», а новая вне окна её не перекрыла.
  for (const d of currentVehicleDocs(input.docs)) {
    const kind = DOC_KIND[d.doc_type];
    const plate = plates.get(d.vehicle_id);
    // Нет в plates — машина в архиве (или чужая): шкала архива не знает.
    if (!kind || plate === undefined) continue;
    if (d.expires_on > end) continue;
    if (d.expires_on < today) {
      // Истёкшая гарантия/пакет — не долг: сотня машин из импорта горела бы красным (04.10).
      if (SERVICE_DOC_TYPES.has(d.doc_type)) continue;
      items.push({ date: d.expires_on, kind, vehicleId: d.vehicle_id, plate, overdue: true });
    } else {
      items.push({ date: d.expires_on, kind, vehicleId: d.vehicle_id, plate, overdue: false });
    }
  }

  for (const p of input.policies ?? []) {
    if (p.status !== "active") continue;
    const vehicleId = p.vehicle_id ?? null;
    const plate = vehicleId ? plates.get(vehicleId) : null;
    if (vehicleId && plate === undefined) continue;
    const label = vehicleId ? undefined : p.insurer || p.kind || undefined;
    const base = { vehicleId, plate: plate ?? null, ...(label ? { label } : {}), overdue: false };
    // Истёкший, но всё ещё активный полис — долг, как просроченный документ: красным
    // в начале первого месяца (лента тоже держит его красным, policyDeadlines).
    if (p.expires_on && p.expires_on < today) items.push({ ...base, date: p.expires_on, kind: "policyEnd", overdue: true });
    else if (p.expires_on && inWindow(p.expires_on)) items.push({ ...base, date: p.expires_on, kind: "policyEnd" });
    // Прошедший последний день расторжения не показываем: договор уже продлился,
    // делать нечего — лента о нём тоже молчит.
    const notice = noticeDeadline(p);
    if (notice && inWindow(notice)) items.push({ ...base, date: notice, kind: "policyNotice" });
  }

  // Срок огнетушителя — конец месяца; просроченный краснеет, как fxTone на карточке.
  for (const [vehicleId, due] of input.fx) {
    const plate = plates.get(vehicleId);
    if (plate === undefined || due > end) continue;
    items.push({ date: due, kind: "extinguisher", vehicleId, plate, overdue: due < today });
  }

  items.sort((a, b) => a.date.localeCompare(b.date) || (a.plate ?? "").localeCompare(b.plate ?? ""));
  return { items, policiesHidden: input.policies === null };
}

/**
 * Три месяца шкалы (текущий + 2). Просроченное — в начале первого месяца. Сроки
 * за пределами окна сюда не приходят (их отсекает deadlineItems по windowEnd).
 */
export function deadlineMonths(items: DeadlineItem[], today: string): { month: string; items: DeadlineItem[] }[] {
  const y = Number(today.slice(0, 4));
  const m0 = Number(today.slice(5, 7)) - 1;
  const months = [0, 1, 2].map((i) => {
    const d = new Date(Date.UTC(y, m0 + i, 1));
    return { month: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`, items: [] as DeadlineItem[] };
  });
  for (const it of items) {
    const key = it.date.slice(0, 7);
    // Просроченное (месяц раньше текущего) — в первый.
    const target = key <= months[0].month ? months[0] : months.find((m) => m.month === key);
    target?.items.push(it);
  }
  for (const m of months) m.items.sort((a, b) => a.date.localeCompare(b.date));
  return months;
}
