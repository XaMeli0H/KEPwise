// src/lib/reminders/query.ts
// Unified "what needs attention" feed, aggregated live over fleet/personnel/
// complaints/fuel. Each underlying query is RLS-scoped, so users only see
// signals from modules they can access.
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { DEFAULT_ITEM_LABEL_KEY } from "@/lib/personnel/onboarding-items";
import { getComplaints } from "@/lib/complaints/query";
import { getFuelOverview } from "@/lib/fuel/query";
import { FUEL_OVERVIEW_MONTHS, fuelWindowStart } from "@/lib/fuel/window";
import { ausweisValid } from "@/lib/marktzugang/calc";
import {
  NACHWEIS_RULES,
  MA_DOC_NAME_KEY,
  isGueterkraftRequired,
  latestByType,
  nachweisStatus,
  nachweisValidUntil,
  type NachweisCycle,
} from "@/lib/marktzugang/nachweise";
import { exemptionRoute, isDocRequired } from "@/lib/marktzugang/exemptions";
import { registrationReminder } from "@/lib/marktzugang/readiness";
import { getOpenVehicleTasks } from "@/lib/vehicle-tasks/query";
import { getInspectionOverview } from "@/lib/inspection/query";
import { isBirthdaySoon } from "@/lib/reminders/birthday";
import { policyDeadlines } from "@/lib/insurance/deadlines";
import { insuranceKindInfo } from "@/lib/insurance/kinds";
import { resolveResponsible } from "@/lib/responsibilities/resolve";
import { daysUntil as wsDaysUntil, nextCheckDate as wsNextCheckDate } from "@/lib/workshop/logic";
import { t, tFormat } from "@/lib/i18n/messages";
import {
  MA_DOCUMENT_TYPES,
  type MaDocumentType,
  type OrgResponsibility,
  type ResponsibilityCategory,
  type VehicleClass,
} from "@/types/database";

export type ReminderSeverity = "red" | "yellow";
export type ReminderCategory =
  | "service"
  | "ausweis"
  | "complaint"
  | "fuel"
  | "task"
  | "document"
  | "birthday"
  | "inspection"
  | "security"
  | "compliance"
  | "damage"
  | "stock"
  | "warranty"
  | "uvv"
  | "card"
  | "insurance"
  | "onboarding";
export type Reminder = {
  key: string;
  category: ReminderCategory;
  title: string;
  detail: string;
  href: string;
  severity: ReminderSeverity;
  /** Требует решения (vs. информационное — ДР, аномалии топлива). */
  actionRequired: boolean;
  /** Для обхода: дней до срока (≤0 — просрочен); рендерится локализованно. */
  daysUntil?: number | null;
  /**
   * Поимённый адресат (`organization_members.id`) — перебивает маршрутизацию по
   * категории. Нужен приёму на работу: одежду выдаёт кладовщик, сканер — мастер,
   * и слать оба кадровику значит слать их в никуда.
   */
  memberId?: string | null;
};

const SERVICE_SOON = 2000; // km
const SERVICE_URGENT = 500; // km

// Заголовок строки про авто: госномер + модель («B-DT 2002 · Ford Transit»).
// Голый номер парка («2», авто-нумерация БД) в ленте уведомлений не говорит ничего.
function vehicleTitle(
  plate: string | null | undefined,
  make?: string | null,
  model?: string | null,
): string {
  const name = [make, model].filter(Boolean).join(" ");
  if (!plate) return name;
  return name ? `${plate} · ${name}` : plate;
}
const AUSWEIS_SOON_DAYS = 60;
const DOC_SOON_DAYS = 60;
const BIRTHDAY_WINDOW_DAYS = 7;
/**
 * Сколько дней человек считается новичком для напоминаний о приёме.
 *
 * Три месяца — с запасом на испытательный срок. Дальше оформление либо
 * закончено, либо о нём напоминает не лента, а отдел кадров.
 */
const ONBOARDING_WINDOW_DAYS = 90;

function addDays(iso: string, days: number): string {
  const d = new Date(iso);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

// Категория уведомления → категория ответственности (кому слать).
// «security» здесь нет: такие уведомления персональные, добавляются адресно.
const REMINDER_RESPONSIBILITY: Partial<Record<ReminderCategory, ResponsibilityCategory>> = {
  service: "fleet",
  ausweis: "hr",
  complaint: "claims",
  fuel: "fuel",
  task: "fleet",
  document: "fleet",
  birthday: "hr",
  inspection: "inspection",
  compliance: "compliance",
  damage: "fleet",
  card: "fuel",
  stock: "fleet",
  warranty: "fleet",
  uvv: "fleet",
  // Полисы уходят ответственному за парк: большинство из них — Kfz, и цена
  // ошибки его: машина без действующей страховки не выедет. Полисы на фирму
  // редки, и владелец видит их как запасной адресат.
  insurance: "fleet",
  // Приём на работу — кадровое дело; поимённые пункты уходят своим адресатам
  // через `Reminder.memberId`, а всё остальное (конец стажировки, решение по
  // человеку) — кадровику.
  onboarding: "hr",
};

// Цикл обновления → i18n-ключ maCycle<...>.
const MA_CYCLE_KEY: Record<NachweisCycle, string> = {
  quarterly: "maCycleQuarterly",
  yearly: "maCycleYearly",
  on_change: "maCycleOnChange",
  until_expiry: "maCycleUntilExpiry",
};

// Как и блоки 2 (Ausweis)/6 (Zulassung) выше, getReminders(orgId) не знает locale
// зрителя (роутинг по ответственным происходит до рендера) — строки строятся
// фиксированной локалью "de" через те же t()/tFormat(), что и остальной i18n.
function maDocName(docType: MaDocumentType): string {
  return t("de", MA_DOC_NAME_KEY[docType]);
}

function maCycleDetail(docType: MaDocumentType): string {
  return t("de", MA_CYCLE_KEY[NACHWEIS_RULES[docType].cycle]);
}

/**
 * Оставить уведомления, адресованные конкретному человеку: ответственный за категорию
 * (из настроек), а если ответственного нет — владелец компании. Чистая логика.
 */
export function visibleReminders(
  reminders: Reminder[],
  opts: {
    responsibilities: Pick<OrgResponsibility, "category" | "member_id">[];
    viewerMemberId: string | null;
    ownerMemberId: string | null;
  },
): Reminder[] {
  if (!opts.viewerMemberId) return [];
  return reminders.filter((r) => {
    // Поимённый адресат сильнее категории: если напоминание завели на кладовщика,
    // кадровику оно не нужно, даже если категория его.
    if (r.memberId != null) return r.memberId === opts.viewerMemberId;
    const category = REMINDER_RESPONSIBILITY[r.category];
    if (!category) return false;
    const responsible = resolveResponsible(category, opts.responsibilities, opts.ownerMemberId);
    return responsible != null && responsible === opts.viewerMemberId;
  });
}

// React cache(): страница /reminders и колокольчик в оболочке — один рендер,
// один прогон движка, а не два.
export const getReminders = cache(async (orgId: string): Promise<Reminder[]> => {
  const supabase = await createClient();
  const today = new Date().toISOString().slice(0, 10);
  const soonCutoff = addDays(today, AUSWEIS_SOON_DAYS);
  const ONBOARDING_WINDOW = addDays(today, -ONBOARDING_WINDOW_DAYS);
  const out: Reminder[] = [];

  // Сотрудники организации — ОДИН запрос на весь движок. До 12.09 их было три
  // с разными колонками (удостоверения, дни рождения, приём на работу), и
  // вместе с оболочкой employees читались четыре раза на каждую страницу.
  const { data: staffRows } = await supabase
    .from("employees")
    .select("id, full_name, is_driver, archived_at, birth_date, job_role, onboarding, employed_since")
    .eq("organization_id", orgId)
    .is("archived_at", null);
  const staff = staffRows ?? [];

  // 1. Service due (km until service <= threshold).
  const { data: vehicles } = await supabase
    .from("vehicles")
    .select(
      "id, fleet_number, plate_number, make, model, current_odometer, last_service_odometer, service_interval_km",
    )
    .eq("organization_id", orgId)
    .eq("is_archived", false);
  for (const v of vehicles ?? []) {
    const kmUntil = v.last_service_odometer + v.service_interval_km - v.current_odometer;
    if (kmUntil <= SERVICE_SOON) {
      out.push({
        key: `service-${v.id}`,
        category: "service",
        title: vehicleTitle(v.plate_number, v.make, v.model),
        detail: `${Math.max(kmUntil, 0)} km`,
        href: `/fleet/${v.id}`,
        severity: kmUntil <= SERVICE_URGENT ? "red" : "yellow",
        actionRequired: true,
      });
    }
  }

  // 2. Ausweis missing / expired / expiring within 60 days (active drivers).
  const drivers = staff;
  const { data: docs } = await supabase
    .from("employee_documents")
    .select("employee_id, expires_on")
    .eq("organization_id", orgId)
    .eq("doc_type", "ausweis");
  const ausweisByEmp = new Map<string, (string | null)[]>();
  for (const d of docs ?? []) {
    const list = ausweisByEmp.get(d.employee_id) ?? [];
    list.push(d.expires_on);
    ausweisByEmp.set(d.employee_id, list);
  }
  for (const e of (drivers ?? []).filter((x) => x.is_driver)) {
    const list = ausweisByEmp.get(e.id) ?? [];
    const hasValid = list.some((exp) => ausweisValid(exp, today));
    if (!hasValid) {
      out.push({
        key: `ausweis-${e.id}`,
        category: "ausweis",
        title: e.full_name,
        detail: "",
        href: "/marktzugang",
        severity: "red",
        actionRequired: true,
      });
    } else {
      // valid but expiring soon?
      const expiringSoon = list.some(
        (exp) => exp !== null && exp >= today && exp <= soonCutoff,
      );
      if (expiringSoon) {
        out.push({
          key: `ausweis-soon-${e.id}`,
          category: "ausweis",
          title: e.full_name,
          detail: "",
          href: "/marktzugang",
          severity: "yellow",
          actionRequired: true,
        });
      }
    }
  }

  // 3. Complaints overdue (>3 days without update, not resolved).
  const complaints = await getComplaints(orgId);
  for (const c of complaints.filter((x) => x.overdue)) {
    out.push({
      key: `complaint-${c.id}`,
      category: "complaint",
      title: c.parcel_number || c.driverName,
      detail: c.occurred_on,
      href: `/complaints/${c.id}`,
      severity: "red",
      actionRequired: true,
    });
  }

  // 4. Fuel over-consumption (latest month flagged).
  // Окно 13 месяцев: колокольчик считается на каждой странице, вся история
  // ему не нужна (последний месяц и предыдущий для тренда).
  const fuel = await getFuelOverview(orgId, { sinceIso: fuelWindowStart(today, FUEL_OVERVIEW_MONTHS) });
  for (const f of fuel) {
    if (f.latest?.anomaly) {
      out.push({
        key: `fuel-${f.vehicleId}`,
        category: "fuel",
        title: vehicleTitle(f.plateNumber, f.make, f.model),
        detail: f.latest.lPer100 != null ? `${f.latest.lPer100.toFixed(1)} L/100km` : "",
        href: `/fuel/${f.vehicleId}`,
        severity: "yellow",
        actionRequired: false,
      });
    }
  }

  // 5. Открытые задачи на авто (просроченные — красные).
  const tasks = await getOpenVehicleTasks(orgId);
  for (const tk of tasks) {
    const overdue = tk.due_date != null && tk.due_date < today;
    out.push({
      key: `task-${tk.id}`,
      category: "task",
      title: vehicleTitle(tk.plate_number, tk.make, tk.model) || tk.title,
      detail: tk.title,
      href: `/fleet/${tk.vehicle_id}`,
      severity: overdue ? "red" : "yellow",
      actionRequired: true,
    });
  }

  // 6. Документы авто: истекают/истекли + отсутствует прописка (Zulassung).
  // Подписи те же, что в карточке машины.
  const VDOC_NAME_KEY: Record<string, string> = {
    registration: "vdocRegistration",
    accounting_control: "vdocAccounting",
    insurance: "vdocInsurance",
    tuv_hu: "vdocTuvHu",
    leasing: "vdocLeasing",
    other: "otherDoc",
  };

  const [{ data: vDocs }, { data: activeVehicles }] = await Promise.all([
    readAll((from, to) =>
      supabase
        .from("vehicle_documents")
        .select("id, vehicle_id, doc_type, expires_on")
        .eq("organization_id", orgId)
        .order("id")
        .range(from, to),
    ),
    supabase
      .from("vehicles")
      .select("id, fleet_number, plate_number, make, model")
      .eq("organization_id", orgId)
      .eq("is_archived", false),
  ]);
  const docSoonCutoff = addDays(today, DOC_SOON_DAYS);
  const fleetById = new Map(
    (activeVehicles ?? []).map((v) => [v.id, vehicleTitle(v.plate_number, v.make, v.model)]),
  );
  const hasRegistration = new Set<string>();
  for (const d of vDocs ?? []) {
    if (d.doc_type === "registration") hasRegistration.add(d.vehicle_id);
    if (!fleetById.has(d.vehicle_id)) continue; // только активные авто
    if (d.expires_on && d.expires_on <= docSoonCutoff) {
      const expired = d.expires_on < today;
      out.push({
        key: `vdoc-${d.id}`,
        category: "document",
        title: fleetById.get(d.vehicle_id) ?? "",
        // Без названия документа строка читалась как «что-то истекло»: у машины
        // их несколько, а просроченная страховка и просроченный ТÜV — разные
        // по тяжести вещи.
        detail: `${t("de", VDOC_NAME_KEY[d.doc_type] ?? "otherDoc")} · ${d.expires_on}`,
        href: `/fleet/${d.vehicle_id}`,
        severity: expired ? "red" : "yellow",
        actionRequired: true,
      });
    }
  }
  // 6a. Полисы из реестра страховок. Два срока: полис истекает — и отдельно
  // Kündigungsfrist, после которого договор молча продлевается на год. Второй
  // для немецкого рынка важнее: пропустил — платишь ещё год.
  //
  // Запрос RLS-scoped: у кого нет модуля «Страховки», тот и строк не увидит.
  const { data: policies } = await supabase
    .from("insurance_policies")
    .select("id, scope, vehicle_id, kind, kind_note, insurer, expires_on, main_due_on, notice_months, status")
    .eq("organization_id", orgId);

  for (const p of policies ?? []) {
    // Полис на архивную машину не тревожит: сама машина уже вне работы.
    if (p.scope === "vehicle" && p.vehicle_id && !fleetById.has(p.vehicle_id)) continue;
    const kindName =
      p.kind === "other" && p.kind_note
        ? p.kind_note
        : t("de", insuranceKindInfo(p.kind)?.labelKey ?? "optionOther");
    // Что именно застраховано: машина по госномеру, иначе — сам вид полиса.
    const subject =
      p.scope === "vehicle" && p.vehicle_id ? (fleetById.get(p.vehicle_id) ?? kindName) : kindName;

    for (const d of policyDeadlines(p, today)) {
      out.push({
        key: `policy-${d.kind}-${p.id}`,
        category: "insurance",
        title: subject,
        detail: `${t("de", d.kind === "notice" ? "insNoticeDue" : "insPolicyExpires")} · ${d.date}`,
        href: `/insurance/${p.id}`,
        severity: d.severity,
        actionRequired: true,
      });
    }
  }

  // Отсутствует прописка (Zulassung, обязательна в Германии) — одна агрегированная
  // строка, чтобы не превращать ленту во флуд при пустых документах.
  const missingReg = [...fleetById.keys()].filter((id) => !hasRegistration.has(id));
  if (missingReg.length > 0) {
    out.push({
      key: "vdoc-missing-reg",
      category: "document",
      title: "Zulassung",
      detail: String(missingReg.length),
      href: "/fleet",
      severity: "red",
      actionRequired: true,
    });
  }

  // 7. Дни рождения сотрудников (информационное).
  const birthdayEmps = staff.filter((e) => e.birth_date != null);
  for (const e of birthdayEmps ?? []) {
    if (isBirthdaySoon(e.birth_date, today, BIRTHDAY_WINDOW_DAYS)) {
      out.push({
        key: `birthday-${e.id}`,
        category: "birthday",
        title: e.full_name,
        detail: e.birth_date ?? "",
        href: `/employees/${e.id}`,
        severity: "yellow",
        actionRequired: false,
      });
    }
  }

  // 8. Обход авто: просрочен или подходит срок — напоминания за 10/5/1 день.
  const inspections = await getInspectionOverview(orgId);
  for (const r of inspections) {
    const upcoming = r.daysUntil != null && r.daysUntil > 0 && r.daysUntil <= 10;
    if (!r.due && !upcoming) continue;
    const overdue = r.due; // просрочен или ещё не осматривался
    const severity: ReminderSeverity =
      overdue || (r.daysUntil != null && r.daysUntil <= 1) ? "red" : "yellow";
    out.push({
      key: `inspection-${r.vehicleId}`,
      category: "inspection",
      title: vehicleTitle(r.plateNumber, r.make, r.model),
      detail: r.nextDue ?? r.lastInspectedOn ?? "",
      href: `/inspection/${r.vehicleId}`,
      severity,
      actionRequired: overdue || (r.daysUntil != null && r.daysUntil <= 1),
      daysUntil: r.due ? (r.daysUntil ?? null) : r.daysUntil,
    });
  }

  // 9. Marktzugang (Postgesetz §§ 4–6): справки фирмы (Nachweise) + срочность
  // регистрации в Anbieterverzeichnis Bundesnetzagentur. В отличие от бывшей
  // добровольной PQ-KEP-анкеты, требование действует на любую организацию —
  // «активности» профиля здесь не проверяем (см. buildReadinessInput).
  {
    const [{ data: maDocs }, { data: maProfile }, { data: maActiveVehicles }] = await Promise.all([
      supabase
        .from("ma_documents")
        .select("doc_type, issued_on, valid_until")
        .eq("organization_id", orgId)
        // Свежайшая запись на тип — как в buildReadinessInput/latestByType:
        // при двух записях одного дня совпадает со страницей /marktzugang/documents.
        .order("issued_on", { ascending: false })
        .order("created_at", { ascending: false }),
      supabase
        .from("ma_company_profiles")
        .select("bnetza_status, bnetza_provisional_until")
        .eq("organization_id", orgId)
        .maybeSingle(),
      supabase
        .from("vehicles")
        .select("vehicle_class")
        .eq("organization_id", orgId)
        .eq("is_archived", false),
    ]);
    const gueterkraftNeeded = isGueterkraftRequired(
      (maActiveVehicles ?? []).map((v) => v.vehicle_class as VehicleClass),
    );
    const typedMaDocs = (maDocs ?? []).map((d) => ({
      doc_type: d.doc_type as MaDocumentType,
      issued_on: d.issued_on as string,
      valid_until: (d.valid_until as string | null) ?? null,
    }));
    const route = exemptionRoute(typedMaDocs, today);
    // Заявление уже подано, только если профиль есть и его статус сдвинулся с
    // «не подано» — та же трактовка, что в buildReadinessInput.
    const registrationStarted = maProfile != null && maProfile.bnetza_status !== "not_submitted";
    const latestDocs = latestByType(typedMaDocs);
    for (const docType of MA_DOCUMENT_TYPES) {
      const required = isDocRequired(docType, route, {
        gueterkraftRequired: gueterkraftNeeded,
        registrationStarted,
      });
      const latest = latestDocs.get(docType) ?? null;
      const status = nachweisStatus(latest, today, required);
      if (status === "ok" || status === "not_required") continue;
      if (status === "missing") {
        out.push({
          key: `ma-doc-${docType}`,
          category: "compliance",
          title: tFormat("de", "maRemMissing", { name: maDocName(docType) }),
          detail: maCycleDetail(docType),
          href: "/marktzugang/documents",
          severity: "red",
          actionRequired: true,
        });
        continue;
      }
      // status is "expiring" | "expired" — latest is guaranteed non-null here.
      const until = latest ? nachweisValidUntil(latest) : null;
      const days = until ? Math.round((Date.parse(until) - Date.parse(today)) / 86_400_000) : null;
      out.push({
        key: `ma-doc-${docType}`,
        category: "compliance",
        title:
          status === "expired"
            ? tFormat("de", "maRemExpired", { name: maDocName(docType) })
            : tFormat("de", "maRemExpiring", { name: maDocName(docType), days: days ?? 0 }),
        detail: maCycleDetail(docType),
        href: "/marktzugang/documents",
        severity: status === "expired" ? "red" : "yellow",
        actionRequired: true,
        daysUntil: days,
      });
    }

    // Срочность регистрации в Anbieterverzeichnis — та же чистая функция, что
    // и чек-пункт "registration" в computeReadiness (readiness.ts), чтобы лента
    // и индекс готовности не расходились в трактовке порога 90 дней.
    const regReminder = registrationReminder(maProfile ?? null, today);
    if (regReminder) {
      out.push({
        key: regReminder.key,
        category: "compliance",
        title: t("de", regReminder.labelKey),
        detail: "",
        href: "/marktzugang/profile",
        severity: regReminder.severity,
        actionRequired: true,
        daysUntil: regReminder.daysUntil,
      });
    }
  }

  // 10. Осмотры повреждений без подписи проверяющего — зафиксированы мастером
  // замены авто (одна подпись водителя, без виновника/оценки, см. 077) и
  // ждут дозаполнения на /fleet/[id]/damage. getReminders вызывается из
  // layout.tsx на КАЖДОЙ странице — без окна по дате запрос тянул бы все
  // submitted-осмотры вложенными подписями за всю историю парка (078-ревью).
  // Окно 90 дней заодно убирает вечно висящие напоминания по старым осмотрам.
  const inspectionCutoff = new Date(Date.now() - 90 * 86_400_000).toISOString();
  const { data: incompleteInspRaw } = await supabase
    .from("vehicle_damage_inspections")
    .select(
      "id, vehicle_id, vehicle:vehicles(plate_number, make, model, is_archived), " +
        "signatures:vehicle_damage_signatures(role)",
    )
    .eq("organization_id", orgId)
    .eq("status", "submitted")
    .gte("submitted_at", inspectionCutoff);
  for (const insp of (incompleteInspRaw ?? []) as unknown as {
    id: string;
    vehicle_id: string;
    vehicle: { plate_number: string; make: string; model: string; is_archived: boolean } | null;
    signatures: { role: string }[];
  }[]) {
    if (!insp.vehicle || insp.vehicle.is_archived) continue;
    if (insp.signatures.some((s) => s.role === "inspector")) continue;
    out.push({
      key: `damage-${insp.id}`,
      category: "damage",
      title: vehicleTitle(insp.vehicle.plate_number, insp.vehicle.make, insp.vehicle.model),
      detail: "",
      href: `/fleet/${insp.vehicle_id}/damage`,
      severity: "yellow",
      actionRequired: true,
    });
  }

  // Red first.
  // 11. Мастерская: остаток ниже минимума. Как и остальные блоки, строки —
  // фиксированной локалью "de" (getReminders не знает локали зрителя).
  const [{ data: wsItems }, { data: wsMoves }] = await Promise.all([
    supabase
      .from("workshop_items")
      .select("id, name, unit, min_quantity")
      .eq("organization_id", orgId)
      .is("archived_at", null)
      .gt("min_quantity", 0),
    // Журнал движений растёт бесконечно; остаток — сумма по нему. Без страниц
    // лента и карточка позиции считали три разных числа для одного остатка.
    readAll((from, to) =>
      supabase
        .from("workshop_movements")
        .select("item_id, kind, quantity")
        .eq("organization_id", orgId)
        .order("id")
        .range(from, to),
    ),
  ]);
  if (wsItems?.length) {
    const byItem = new Map<string, number>();
    for (const m of wsMoves ?? []) {
      const delta = m.kind === "in" ? Number(m.quantity) : -Number(m.quantity);
      byItem.set(m.item_id, (byItem.get(m.item_id) ?? 0) + delta);
    }
    for (const it of wsItems) {
      const balance = byItem.get(it.id) ?? 0;
      const min = Number(it.min_quantity);
      if (balance >= min) continue;
      out.push({
        key: `stock-${it.id}`,
        category: "stock",
        title: it.name,
        detail: `${balance} / min ${min}`,
        href: `/workshop/stock/${it.id}`,
        severity: "yellow",
        actionRequired: true,
      });
    }
  }

  // 12. Гарантии: истекают в ближайшие 30 дней (работы из ремонтов + активное
  // оборудование). Уже истёкшие в колокольчик не сыпем — для них есть сводка.
  const warrantyCutoff = addDays(today, 30);
  const [{ data: warrRepairs }, { data: wsEquip }] = await Promise.all([
    supabase
      .from("repairs")
      .select("id, vehicle_id, work_warranty_until, vehicle:vehicles(plate_number, make, model)")
      .eq("organization_id", orgId)
      .gte("work_warranty_until", today)
      .lte("work_warranty_until", warrantyCutoff),
    supabase
      .from("workshop_equipment")
      .select("id, name, warranty_until, uvv_interval_months, status")
      .eq("organization_id", orgId)
      .eq("status", "active"),
  ]);
  for (const r of (warrRepairs ?? []) as unknown as {
    id: string;
    vehicle_id: string;
    work_warranty_until: string;
    vehicle: { plate_number: string; make: string; model: string } | null;
  }[]) {
    out.push({
      key: `warranty-repair-${r.id}`,
      category: "warranty",
      title: r.vehicle
        ? vehicleTitle(r.vehicle.plate_number, r.vehicle.make, r.vehicle.model)
        : t("de", "wsWarrantyWorks"),
      detail: `${t("de", "wsWarrantyUntil")} ${r.work_warranty_until}`,
      href: `/fleet/${r.vehicle_id}?tab=repairs`,
      severity: "yellow",
      actionRequired: false,
      daysUntil: wsDaysUntil(r.work_warranty_until, today),
    });
  }

  // 13. UVV-проверки оборудования: первая не проведена / скоро / просрочена.
  const { data: wsChecks } = await readAll((from, to) =>
    supabase
      .from("workshop_equipment_checks")
      .select("equipment_id, checked_on")
      .eq("organization_id", orgId)
      .order("checked_on", { ascending: false })
      .range(from, to),
  );
  const lastCheckByEq = new Map<string, string>();
  for (const c of wsChecks ?? []) {
    if (!lastCheckByEq.has(c.equipment_id)) lastCheckByEq.set(c.equipment_id, c.checked_on);
  }
  for (const eq of (wsEquip ?? []) as {
    id: string;
    name: string;
    warranty_until: string | null;
    uvv_interval_months: number | null;
    status: string;
  }[]) {
    if (eq.warranty_until && eq.warranty_until >= today && eq.warranty_until <= warrantyCutoff) {
      out.push({
        key: `warranty-equipment-${eq.id}`,
        category: "warranty",
        title: eq.name,
        detail: `${t("de", "wsWarrantyUntil")} ${eq.warranty_until}`,
        href: "/workshop/equipment",
        severity: "yellow",
        actionRequired: false,
        daysUntil: wsDaysUntil(eq.warranty_until, today),
      });
    }
    if (!eq.uvv_interval_months) continue;
    const last = lastCheckByEq.get(eq.id) ?? null;
    const next = wsNextCheckDate(last, eq.uvv_interval_months);
    if (!next) {
      out.push({
        key: `uvv-${eq.id}`,
        category: "uvv",
        title: eq.name,
        detail: t("de", "wsCheckFirstDue"),
        href: "/workshop/equipment",
        severity: "yellow",
        actionRequired: true,
      });
    } else if (next < today) {
      out.push({
        key: `uvv-${eq.id}`,
        category: "uvv",
        title: eq.name,
        detail: `${t("de", "wsCheckOverdue")} · ${next}`,
        href: "/workshop/equipment",
        severity: "red",
        actionRequired: true,
        daysUntil: wsDaysUntil(next, today),
      });
    } else if (next <= addDays(today, 30)) {
      out.push({
        key: `uvv-${eq.id}`,
        category: "uvv",
        title: eq.name,
        detail: `${t("de", "wsNextCheck")}: ${next}`,
        href: "/workshop/equipment",
        severity: "yellow",
        actionRequired: true,
        daysUntil: wsDaysUntil(next, today),
      });
    }
  }

  // 14. Топливные карты: срок истекает в ближайшие 30 дней или уже вышел, а
  // также утерянные/заблокированные — их надо перевыпустить.
  const { data: cards } = await supabase
    .from("fuel_cards")
    .select("id, card_number, valid_until, status")
    .eq("organization_id", orgId)
    .in("status", ["active", "lost", "blocked"]);
  for (const c of (cards ?? []) as {
    id: string; card_number: string; valid_until: string | null; status: string;
  }[]) {
    if (c.status === "lost" || c.status === "blocked") {
      out.push({
        key: `card-${c.id}`,
        category: "card",
        title: c.card_number,
        detail: t("de", c.status === "lost" ? "fcStLost" : "fcStBlocked"),
        href: `/cards/registry/${c.id}`,
        severity: "yellow",
        actionRequired: true,
      });
      continue;
    }
    if (!c.valid_until) continue;
    const days = wsDaysUntil(c.valid_until, today);
    if (days < 0) {
      out.push({
        key: `card-${c.id}`,
        category: "card",
        title: c.card_number,
        detail: tFormat("de", "fcRemExpired", { number: c.card_number }),
        href: `/cards/registry/${c.id}`,
        severity: "red",
        actionRequired: true,
        daysUntil: days,
      });
    } else if (days <= 30) {
      out.push({
        key: `card-${c.id}`,
        category: "card",
        title: c.card_number,
        detail: tFormat("de", "fcRemExpiring", { number: c.card_number, days: String(days) }),
        href: `/cards/registry/${c.id}`,
        severity: "yellow",
        actionRequired: true,
        daysUntil: days,
      });
    }
  }

  // 15. Приём на работу: конец стажировки, решение по человеку и незакрытые
  // пункты чек-листа. Отдельной группой, а не вперемешку со сроками ТО:
  // «оформить человека» и «поменять масло» — разговоры к разным людям и с
  // разной ценой промедления.
  const newcomers = staff;
  const [{ data: periodRows }, { data: obItems }] = await Promise.all([
    readAll((from, to) =>
      supabase
        .from("employment_periods")
        .select("employee_id, kind, starts_on, ends_on")
        .eq("organization_id", orgId)
        .order("id")
        .range(from, to),
    ),
    supabase
      .from("onboarding_items")
      .select("key, title, roles, responsible_member_id, due_days, is_active")
      .eq("organization_id", orgId)
      .eq("is_active", true),
  ]);

  const byEmployee = new Map<string, { kind: string; starts_on: string; ends_on: string | null }[]>();
  for (const p of periodRows ?? []) {
    const key = p.employee_id as string;
    const list = byEmployee.get(key) ?? [];
    list.push({
      kind: p.kind as string,
      starts_on: p.starts_on as string,
      ends_on: (p.ends_on as string | null) ?? null,
    });
    byEmployee.set(key, list);
  }

  const items = (obItems ?? []).map((i) => ({
    key: i.key as string,
    title: (i.title as string) ?? "",
    roles: (i.roles as string[]) ?? [],
    responsible: (i.responsible_member_id as string | null) ?? null,
    dueDays: (i.due_days as number | null) ?? null,
  }));

  for (const e of newcomers ?? []) {
    const id = e.id as string;
    const name = e.full_name as string;
    const periods = byEmployee.get(id) ?? [];

    // Конец стажировки: за пять дней. Раньше — человек ещё работает и решение
    // принимать не на чем; позже — договор не успеют оформить.
    for (const p of periods) {
      if (p.kind !== "internship" || !p.ends_on) continue;
      const days = wsDaysUntil(p.ends_on, today);
      const hasContract = periods.some((c) => c.kind === "contract");
      if (days >= 0 && days <= 5 && !hasContract) {
        out.push({
          key: `onboarding-internship-${id}`,
          category: "onboarding",
          title: name,
          detail: tFormat("de", "remInternshipEnding", { name, days: String(days) }),
          href: `/employees/${id}`,
          severity: "yellow",
          actionRequired: true,
          daysUntil: days,
        });
      } else if (days < 0 && !hasContract) {
        // Стажировка кончилась, контракта нет — красным и без срока давности.
        // Тихо тянуть это нельзя: человек ходит на работу неоформленным, и
        // отвечает за это компания, а не он.
        out.push({
          key: `onboarding-undecided-${id}`,
          category: "onboarding",
          title: name,
          detail: tFormat("de", "remInternshipEnded", { name }),
          href: `/employees/${id}`,
          severity: "red",
          actionRequired: true,
          daysUntil: days,
        });
      }
    }

    // Незакрытые пункты — только по НОВИЧКАМ. У компании, которая завела
    // систему на действующем штате, чек-лист пуст у всех разом: без этого
    // окна лента получает по строке на каждого сотрудника и тонет, а вместе с
    // ней тонут сроки ТО и страховок. Задним числом эти галочки всё равно
    // никто не проставит.
    const startedAt =
      periods.map((p) => p.starts_on).sort().at(-1) ?? (e.employed_since as string | null);
    if (!startedAt || startedAt < ONBOARDING_WINDOW) continue;

    const state = (e.onboarding as Record<string, unknown>) ?? {};
    const role = e.job_role as string;
    const mine = items.filter(
      (i) => (i.roles.length === 0 || i.roles.includes(role)) && !state[i.key],
    );
    if (!mine.length) continue;

    const overdue = e.employed_since
      ? mine.filter((i) => i.dueDays != null && addDays(e.employed_since as string, i.dueDays) < today)
      : [];
    for (const i of overdue) {
      out.push({
        key: `onboarding-overdue-${id}-${i.key}`,
        category: "onboarding",
        title: name,
        detail: tFormat("de", "remOnboardingOverdue", {
          name,
          item: i.title || t("de", DEFAULT_ITEM_LABEL_KEY[i.key] ?? "onboarding"),
        }),
        href: `/employees/${id}`,
        severity: "red",
        actionRequired: true,
        memberId: i.responsible,
      });
    }

    const byOwner = new Map<string | null, number>();
    for (const i of mine) {
      if (overdue.includes(i)) continue;
      byOwner.set(i.responsible, (byOwner.get(i.responsible) ?? 0) + 1);
    }
    for (const [owner, count] of byOwner) {
      out.push({
        key: `onboarding-open-${id}-${owner ?? "any"}`,
        category: "onboarding",
        title: name,
        detail: tFormat("de", "remOnboardingOpen", { name, count: String(count) }),
        href: `/employees/${id}`,
        severity: "yellow",
        actionRequired: true,
        memberId: owner,
      });
    }
  }

  return out.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "red" ? -1 : 1));
});
