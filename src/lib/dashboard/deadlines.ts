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
  /** Локация срока — депо машины или полиса: в «Все локации» строка ведёт туда (`/locations/open`). */
  orgId: string;
  overdue: boolean;
};

/** Полис в объёме ленты плюс то, что нужно шкале: чей он и как подписать. */
export type DeadlinePolicyInput = PolicyDeadlineInput & {
  /** Депо полиса: у полиса без машины локацию больше взять негде. */
  organization_id: string;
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
  /** Машины парка (не в архиве): номер и депо. */
  vehicles: ReadonlyMap<string, { plate: string; orgId: string }>;
  today: string;
}): { items: DeadlineItem[]; policiesHidden: boolean } {
  const { today, vehicles } = input;
  const end = windowEnd(today);
  const items: DeadlineItem[] = [];
  const inWindow = (d: string) => d >= today && d <= end;

  // Сначала действующий срок типа (продление — новая строка), потом окно: иначе
  // старая строка продлённого HU горела бы «просрочено», а новая вне окна её не перекрыла.
  for (const d of currentVehicleDocs(input.docs)) {
    const kind = DOC_KIND[d.doc_type];
    const v = vehicles.get(d.vehicle_id);
    // Нет в vehicles — машина в архиве (или чужая): шкала архива не знает.
    if (!kind || !v) continue;
    if (d.expires_on > end) continue;
    const base = { date: d.expires_on, kind, vehicleId: d.vehicle_id, plate: v.plate, orgId: v.orgId };
    if (d.expires_on < today) {
      // Истёкшая гарантия/пакет — не долг: сотня машин из импорта горела бы красным (04.10).
      if (SERVICE_DOC_TYPES.has(d.doc_type)) continue;
      items.push({ ...base, overdue: true });
    } else {
      items.push({ ...base, overdue: false });
    }
  }

  for (const p of input.policies ?? []) {
    if (p.status !== "active") continue;
    const vehicleId = p.vehicle_id ?? null;
    const v = vehicleId ? vehicles.get(vehicleId) : null;
    if (vehicleId && !v) continue;
    const label = vehicleId ? undefined : p.insurer || p.kind || undefined;
    const base = { vehicleId, plate: v?.plate ?? null, ...(label ? { label } : {}), orgId: v?.orgId ?? p.organization_id, overdue: false };
    // Истёкший, но всё ещё активный полис — долг, как просроченный документ: красным
    // в начале первого месяца (лента тоже держит его красным, policyDeadlines).
    if (p.expires_on && p.expires_on < today) items.push({ ...base, date: p.expires_on, kind: "policyEnd", overdue: true });
    else if (p.expires_on && inWindow(p.expires_on)) items.push({ ...base, date: p.expires_on, kind: "policyEnd" });
    // Прошедший последний день расторжения не показываем: договор уже продлился,
    // делать нечего — лента о нём тоже молчит.
    const notice = noticeDeadline(p, today);
    if (notice && inWindow(notice)) items.push({ ...base, date: notice, kind: "policyNotice" });
  }

  // Срок огнетушителя — конец месяца; просроченный краснеет, как fxTone на карточке.
  for (const [vehicleId, due] of input.fx) {
    const v = vehicles.get(vehicleId);
    if (!v || due > end) continue;
    items.push({ date: due, kind: "extinguisher", vehicleId, plate: v.plate, orgId: v.orgId, overdue: due < today });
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

export type DeadlineKindGroup = {
  kind: DeadlineKind;
  /** По дате, при равной — по номеру. */
  items: DeadlineItem[];
  /** Сколько из них просрочено — для свёрнутой строки «— 3 · 2 просрочено». */
  overdue: number;
};

/**
 * Сроки месяца по виду — одна строка на вид (владелец 05.10: слияние «вид + дата»
 * оставляло башню, когда у HU в месяце десять разных дат). Группы — по самой
 * ранней дате внутри, сами сроки — по дате.
 */
export function groupByKind(items: DeadlineItem[]): DeadlineKindGroup[] {
  const sorted = [...items].sort((a, b) => a.date.localeCompare(b.date) || (a.plate ?? a.label ?? "").localeCompare(b.plate ?? b.label ?? ""));
  const map = new Map<DeadlineKind, DeadlineKindGroup>();
  for (const it of sorted) {
    let g = map.get(it.kind);
    if (!g) map.set(it.kind, (g = { kind: it.kind, items: [], overdue: 0 }));
    g.items.push(it);
    if (it.overdue) g.overdue++;
  }
  return [...map.values()];
}

/**
 * Точки шкалы: одна дата — одна точка, и соседние ближе minGap (налезали бы друг
 * на друга) сливаются в первую из них. Красная, если красна любая из слитых.
 */
export function mergeDots(dots: { x: number; red: boolean }[], minGap: number): { x: number; red: boolean; n: number }[] {
  const out: { x: number; red: boolean; n: number }[] = [];
  for (const d of [...dots].sort((a, b) => a.x - b.x)) {
    const last = out[out.length - 1];
    if (last && d.x - last.x < minGap) {
      last.red ||= d.red;
      last.n++;
    } else out.push({ x: d.x, red: d.red, n: 1 });
  }
  return out;
}
