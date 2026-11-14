"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import { getSessionContext, isAdmin, canEditModule, canWrite, hasModuleAccess, editRefusalCode } from "@/lib/auth/session";
import { isPickScope } from "@/lib/auth/scope";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { companyOrgIdsOf } from "@/lib/personnel/sick-notes-server";
import { employeeFolders } from "@/lib/personnel/employee-paths";
import { ERASURE_KEEP_REFS, erasedEmployeePatch, mustKeepEmployeeRow } from "@/lib/personnel/erasure";
import type { NotIncludedReason } from "@/lib/personnel/export-not-included";
import { explainDbError } from "./explain-error";
import {
  checkDismissalAccess,
  closeDismissalAccess,
  dismissalAccessHold,
  type DismissalAccessStatus,
} from "@/lib/personnel/dismissal-access-server";
import { erasureAccessPlan, type ErasureAccessPlan } from "@/lib/personnel/erasure";
import { eraseImportSnapshotsOf } from "@/lib/import/snapshot-erasure-server";
import { eraseNameTextsOf } from "@/lib/personnel/erasure-names-server";

/**
 * Права субъекта данных (DSGVO Art. 15–17):
 *  - exportEmployeeData — выгрузка всех данных сотрудника (право на доступ/переносимость).
 *  - deleteEmployeeData — безвозвратное удаление (право на забвение).
 */

// Выгрузка данных сотрудника. Доступ: владелец/админ или edit по hr/fleet. Org-scoped.
export async function exportEmployeeData(
  employeeId: string,
): Promise<{ ok: boolean; error?: string; data?: object; notIncludedReason?: NotIncludedReason | null }> {
  const session = await getSessionContext();
  if (!session?.organization) return { ok: false, error: "unauthorized" };
  const allowed =
    isAdmin(session) || canEditModule(session, "hr") || canEditModule(session, "fleet");
  if (!allowed) return { ok: false, error: editRefusalCode(session, "forbidden") };

  const orgId = session.organization.id;
  const supabase = await createClient();
  // Schwerbehinderung (215, ст. 9): только «Сотрудники» (hr, и чтение тоже)
  // или админ фирмы — как сканы больничных. Провайдеру — никогда: isAdmin и
  // hasModuleAccess его пропускают, политика таблицы — нет, и пустой ответ
  // выглядел бы как «не указано». Без права ключа в выгрузке нет вовсе.
  const withHealth = !session.isPlatformAdmin && (isAdmin(session) || hasModuleAccess(session, "hr"));

  // Рабочее время (232): дни и ставки — только фирме с правом `worktime` и
  // админу; провайдеру (сессия поддержки) — никогда, как Schwerbehinderung: его
  // ключ обходит политики, а код дня «K» и ставки он видеть не должен. Читаем
  // служебным ключом, потому что политики таблиц режут и админа без права
  // `worktime`; гард выше уже проверил, что сотрудник из этой организации.
  const withWorktime = !session.isPlatformAdmin && (isAdmin(session) || hasModuleAccess(session, "worktime"));
  // Дни курьера FLEX (245): где человек был в каждый день и заметки о дне.
  // Читает их политика таблицы только с модулем scheduling (или админу), а
  // выгрузку делает и кадровик без него — у него запрос вернул бы ноль строк
  // без ошибки, и пустой список выглядел бы как «записей нет». Поэтому без
  // права таблица не читается, в файле стоит `courierDays: null`, а ключ назван
  // в `notIncluded`.
  // Провайдеру — никогда, как Schwerbehinderung и рабочее время: в заметке
  // бывает «krank bis Fr», а hasModuleAccess и политика таблицы его пропускают.
  const withCourierDays = !session.isPlatformAdmin && hasModuleAccess(session, "scheduling");
  let wtAdmin: ReturnType<typeof createAdminClient> | null = null;
  if (withWorktime) {
    try {
      wtAdmin = createAdminClient();
    } catch {
      return { ok: false, error: "serviceKeyMissing" };
    }
  }

  const [
    { data: employee },
    { data: documents },
    { data: sickLeaves },
    { data: leaves },
    healthRes,
    vacationYearsRes,
    wtDaysRes,
    wtPayRes,
    wtMonthsRes,
    wtSettingsRes,
    wtEventsRes,
    courierDaysRes,
  ] =
    await Promise.all([
      supabase.from("employees").select("*").eq("id", employeeId).eq("organization_id", orgId).single(),
      // Выгрузка по ст. 15 обязана быть полной: документы, больничные и отпуска
      // за все годы — страницами, без молчаливого обреза по тысяче строк.
      readAll((from, to) =>
        supabase
          .from("employee_documents")
          .select("*")
          .eq("employee_id", employeeId)
          .eq("organization_id", orgId)
          .order("created_at")
          .order("id")
          .range(from, to),
      ),
      // Сканы (186) — вложением: RLS отдаёт их только hr|scheduling.
      readAll((from, to) =>
        supabase
          .from("sick_leaves")
          .select("*, certificates:sick_leave_certificates(file_path, kind, created_at)")
          .eq("employee_id", employeeId)
          .eq("organization_id", orgId)
          .order("starts_on")
          .order("id")
          .range(from, to),
      ),
      readAll((from, to) =>
        supabase
          .from("leaves")
          .select("*")
          .eq("employee_id", employeeId)
          .eq("organization_id", orgId)
          .order("starts_on")
          .order("id")
          .range(from, to),
      ),
      withHealth
        ? supabase
            .from("employee_hr_health")
            .select("severe_disability, updated_at")
            .eq("employee_id", employeeId)
            .eq("organization_id", orgId)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      // Отпуск по годам (214): право, перенос, «осталось на дату». Строк — по
      // одной на год (unique employee_id, year): за человека их единицы, граница
      // ниже — для сторожа unbounded-select, а не настоящий предел.
      supabase
        .from("employee_vacation_years")
        .select(
          "year, entitlement_days, adjustment, balance_days, balance_as_of, carryover_override, updated_by, updated_at",
        )
        .eq("employee_id", employeeId)
        .eq("organization_id", orgId)
        .order("year")
        .limit(500),
      // Дни учёта растут (до двух лет по дню) — только постранично.
      wtAdmin
        ? readAll((from, to) =>
            wtAdmin
              .from("worktime_days")
              // Поля дня (233: часы и код), без служебных: updated_by — uuid другого
              // сотрудника, id/organization_id человеку ничего не говорят (M4 финального ревью).
              .select("work_date, minutes, code, absent_minutes, source, confirmed, updated_at")
              .eq("employee_id", employeeId)
              .eq("organization_id", orgId)
              .order("work_date")
              .range(from, to),
          )
        : Promise.resolve({ data: null, error: null }),
      wtAdmin
        ? wtAdmin
            .from("employee_pay_terms")
            .select("*")
            .eq("employee_id", employeeId)
            .eq("organization_id", orgId)
            .order("valid_from")
            .limit(500)
        : Promise.resolve({ data: null, error: null }),
      // Месяц сотрудника: брутто, дата выплаты, заметка. По строке на
      // месяц, хранится два года — граница для сторожа, а не настоящий предел.
      wtAdmin
        ? wtAdmin
            .from("worktime_employee_months")
            .select("month, gross_cents, paid_on, note, added_manually, updated_at")
            .eq("employee_id", employeeId)
            .eq("organization_id", orgId)
            .order("month")
            .limit(500)
        : Promise.resolve({ data: null, error: null }),
      wtAdmin
        ? wtAdmin
            .from("worktime_employee_settings")
            .select("tracking, reason, updated_at")
            .eq("employee_id", employeeId)
            .eq("organization_id", orgId)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      // Журнал правок его учёта (кто, когда, было → стало) растёт — только постранично.
      wtAdmin
        ? readAll((from, to) =>
            wtAdmin
              .from("worktime_events")
              .select("kind, batch_id, work_date, month, before, after, source, reason, actor_name, created_at")
              .eq("employee_id", employeeId)
              .eq("organization_id", orgId)
              .order("created_at")
              .order("id")
              .range(from, to),
          )
        : Promise.resolve({ data: null, error: null }),
      // Дни курьера растут по строке в день и по строке на каждую правку — только
      // постранично. Все строки, включая снятые: что стояло и когда убрали — тоже
      // данные человека. Поля — явно: кто поставил и кто снял (uuid коллег) и
      // служебные ссылки человеку ничего не говорят, место и тур названы в label.
      withCourierDays
        ? readAll((from, to) =>
            supabase
              .from("courier_day_entries")
              .select("plan_date, kind, label, note, created_at, removed_at")
              .eq("employee_id", employeeId)
              .eq("organization_id", orgId)
              .order("plan_date")
              .order("created_at")
              .order("id")
              .range(from, to),
          )
        : Promise.resolve({ data: null, error: null }),
    ]);

  if (!employee) return { ok: false, error: "not_found" };
  // Сбой чтения Schwerbehinderung — отказ, а не выгрузка без поля: ответ по
  // ст. 15 с молча пропавшим «ja» был бы неполным, а null — враньём «не указано».
  if (healthRes.error) {
    console.error("[employee-data] export: health", healthRes.error.message);
    return { ok: false, error: "errHealthReadFailed" };
  }
  const health = healthRes.data;
  // То же для годов отпуска: перенос и якорь — данные человека по ст. 15, и
  // выгрузка без них при сбое чтения выглядела бы полной.
  if (vacationYearsRes.error) {
    console.error("[employee-data] export: vacation years", vacationYearsRes.error.message);
    return { ok: false, error: "errVacationYearsReadFailed" };
  }
  // Дни и ставки — тоже данные человека по ст. 15: при сбое чтения отказ, а не
  // выгрузка, которая выглядит полной.
  const wtError = wtDaysRes.error ?? wtPayRes.error ?? wtMonthsRes.error ?? wtSettingsRes.error ?? wtEventsRes.error;
  if (wtError) {
    console.error("[employee-data] export: worktime", wtError.message);
    return { ok: false, error: "errWorktimeReadFailed" };
  }
  // И дни курьера: сбой чтения — отказ, а не выгрузка, молча потерявшая их.
  if (courierDaysRes.error) {
    console.error("[employee-data] export: courier days", courierDaysRes.error.message);
    return { ok: false, error: "errCourierDaysReadFailed" };
  }

  // Пути сканов Krankenschein — только кадрам: редактор автопарка видит строки
  // больничных (RLS), но не файлы, а имя файла может нести диагноз.
  const sickRows = (sickLeaves ?? []).map((row) =>
    isAdmin(session) || canEditModule(session, "hr")
      ? row
      : { ...row, certificate_path: undefined, certificates: undefined },
  );

  // Чего в файле нет, потому что у выгружающего нет на это права. Ответ по ст. 15
  // собирают из этого файла: без списка неполная выгрузка выглядела бы полной, и
  // человек не узнал бы, что остальное надо попросить у того, у кого право есть.
  const notIncluded = [
    ...(withWorktime ? [] : ["worktimeDays", "payTerms", "worktimeMonths", "worktimeSettings", "worktimeJournal"]),
    ...(withCourierDays ? [] : ["courierDays"]),
    ...(withHealth ? [] : ["severe_disability"]),
  ];
  // Почему их нет. Аккаунту платформы все три раздела закрыты при любых правах — «нет права»
  // было бы неправдой и отправило бы его искать право, которого ему не дадут; остальным —
  // право, и экран назовёт какое. null — в файл вошло всё.
  const notIncludedReason: NotIncludedReason | null = notIncluded.length ? (session.isPlatformAdmin ? "provider" : "right") : null;

  return {
    ok: true,
    notIncludedReason,
    data: {
      exportedAt: new Date().toISOString(),
      employee,
      documents: documents ?? [],
      sickLeaves: sickRows,
      leaves: leaves ?? [],
      vacationYears: vacationYearsRes.data ?? [],
      ...(withWorktime
        ? {
            worktimeDays: wtDaysRes.data ?? [],
            payTerms: wtPayRes.data ?? [],
            worktimeMonths: wtMonthsRes.data ?? [],
            worktimeSettings: wtSettingsRes.data ?? null,
            worktimeJournal: wtEventsRes.data ?? [],
          }
        : {}),
      // Ключ есть всегда: список — прочитано (пустой — записей нет), null — не читалось.
      courierDays: withCourierDays ? (courierDaysRes.data ?? []) : null,
      ...(withHealth
        ? { severe_disability: (health as { severe_disability: boolean | null } | null)?.severe_disability ?? null }
        : {}),
      notIncluded,
      // И в самом файле: его читают позже и без экрана.
      notIncludedReason,
    },
  };
}

/**
 * Право на стирание (DSGVO Art. 17).
 *
 * Два исхода, и оба — «данных о человеке больше нет»:
 *
 *  • **Удаление строки.** Когда за сотрудником нет подписанных актов передачи и
 *    закреплений машин. Дочерние строки (документы, больничные, отпуска,
 *    уведомления, периоды) уходят каскадом.
 *
 *  • **Обезличивание.** Когда акты есть. Подписанный акт передачи хранится
 *    10 лет по HGB и потому запрещает удаление строки (`ON DELETE RESTRICT` на
 *    `vehicle_handovers.to_employee_id` и `vehicle_assignments.employee_id`).
 *    Раньше это выглядело так: человек нажимал «Удалить безвозвратно»,
 *    внешний ключ отказывал, а интерфейс молчал — запрос субъекта данных
 *    считался выполненным и не выполнялся. Теперь строка остаётся ради актов,
 *    но всё личное из неё вычищается, дочерние таблицы удаляются явно, аккаунт
 *    отвязывается, файлы стираются. Акт продолжает ссылаться на «удалённого
 *    сотрудника» — это и есть стандартный ответ Art. 17 при сроке хранения.
 *
 * Возвращаем `mode`, чтобы интерфейс сказал человеку, что именно произошло.
 */
/**
 * Что стирание сделает со входом человека в фирму — для текста подтверждения
 * (стыки 28.09, п. 3). Стирание отвязывает аккаунт от карточки, и дальше
 * «уволенные с открытым входом» его уже не видят. Поэтому:
 *  • уволенный/архивный с открытым входом — вход закрываем тем же путём, что
 *    увольнение (`close`); закрыть нельзя — стирание откажет (`blocked`);
 *  • действующий сотрудник с открытым входом — вход остаётся, и админ должен
 *    знать это ДО подтверждения (`stays`).
 */
export async function employeeErasurePreview(
  employeeId: string,
): Promise<{ ok: boolean; error?: string; access?: ErasureAccessPlan }> {
  const session = await getSessionContext();
  if (!session || !isAdmin(session) || !session.organization) return { ok: false, error: "forbidden" };
  const supabase = await createClient();
  const { data: employee } = await supabase
    .from("employees")
    .select("id, archived_at, termination_type")
    .eq("id", employeeId)
    .eq("organization_id", session.organization.id)
    .maybeSingle();
  if (!employee) return { ok: false, error: "not_found" };
  let admin: ReturnType<typeof createAdminClient>;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }
  const status = await checkDismissalAccess(admin, employeeId);
  const dismissed = Boolean(employee.archived_at || employee.termination_type);
  return { ok: true, access: erasureAccessPlan(dismissed, status) };
}

export async function deleteEmployeeData(
  employeeId: string,
): Promise<{ ok: boolean; error?: string; mode?: "deleted" | "anonymized"; accountLeftOpen?: boolean }> {
  const session = await getSessionContext();
  if (!session || !isAdmin(session) || !session.organization) return { ok: false, error: "forbidden" };
  // «Все локации» — только чтение (08.10): стирание необратимо, а человек в общем
  // виде смотрит на скрытую активную локацию. Старая вкладка не должна стереть
  // сотрудника «не той» локации — отказ до подписки и до служебного ключа.
  if (isPickScope(session)) return { ok: false, error: "allLocPickToEdit" };
  if (!canWrite(session)) return { ok: false, error: "subscription_read_only" };

  const orgId = session.organization.id;
  const supabase = await createClient();
  // Служебный ключ — ПОСЛЕ гарда выше: ссылки на человека (акты, штрафы,
  // ведомости) после его переезда лежат и в других локациях компании, и
  // пользовательский счётчик с фильтром по текущей их не видел — удаление
  // упиралось в ключ (ночной аудит 27.09, H2). Файлы — тоже по всем локациям.
  let admin: ReturnType<typeof createAdminClient>;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }

  // Сначала собираем пути файлов, пока строки ещё существуют. Сама строка —
  // пользовательским клиентом: это и проверка, что человек из этой локации.
  const [{ data: employee }, { data: documents }, { data: notices }, companyOrgIds, ...refCounts] =
    await Promise.all([
      supabase
        .from("employees")
        .select("photo_path, user_id, archived_at, termination_type")
        .eq("id", employeeId)
        .eq("organization_id", orgId)
        .maybeSingle(),
      // Все пути, а не первая тысяча: необрезанный список — условие, что после
      // стирания в хранилище не останется файлов человека.
      readAll((from, to) =>
        supabase
          .from("employee_documents")
          .select("file_path")
          .eq("employee_id", employeeId)
          .eq("organization_id", orgId)
          .order("id")
          .range(from, to),
      ),
      // HTML-снимок уведомления § 2a содержит полное имя — его тоже стираем.
      supabase.from("employee_ausweis_notices").select("file_path").eq("employee_id", employeeId).eq("organization_id", orgId),
      companyOrgIdsOf(session.organization as { id: string; parent_id?: string | null }),
      // Ссылки, из-за которых строку держим (erasure.ts): внешний ключ глобален,
      // поэтому и счёт — по id человека, без фильтра по организации.
      ...ERASURE_KEEP_REFS.map((ref) =>
        admin.from(ref.table).select("id", { count: "exact", head: true }).eq(ref.column, employeeId),
      ),
    ]);

  if (!employee) return { ok: false, error: "not_found" };
  // Не узнали, есть ли ссылки, — не угадываем: удаление упёрлось бы в ключ.
  const counts = (refCounts as { count: number | null; error: { message: string } | null }[]);
  if (counts.some((c) => c.error)) {
    console.error("[employee-data] erase: reference count failed");
    return { ok: false, error: "errSaveFailed" };
  }

  // Вход в фирму — ДО того, как стирание отвяжет аккаунт (стыки 28.09, п. 3).
  // Раньше `user_id: null` прятал уволенного с открытым входом из списка
  // «уволенные с открытым входом», а сам аккаунт оставался активным — вход без
  // карточки, которого никто уже не видел. Уволенному закрываем тем же путём,
  // что и увольнение (правило цели SEC1a — через dismissalAccessHold; стирает
  // только админ, так что оно пропустит, но правило одно). Не закрылось —
  // стирание не проводим: пусть сначала закроют вход в «Команде и правах».
  let accountLeftOpen = false;
  if (employee.user_id) {
    const dismissed = Boolean(employee.archived_at || employee.termination_type);
    if (dismissed) {
      const hold = await dismissalAccessHold(admin, session, employeeId);
      const status: DismissalAccessStatus = hold
        ? "held"
        : await closeDismissalAccess(admin, employeeId, session.userId);
      if (erasureAccessPlan(true, status) === "blocked") return { ok: false, error: "errEraseCloseAccessFirst" };
    } else {
      // Действующий: вход не трогаем (человек может работать дальше), но и не
      // молчим — экран подтверждения предупредил, результат скажет ещё раз.
      accountLeftOpen = erasureAccessPlan(false, await checkDismissalAccess(admin, employeeId)) === "stays";
    }
  }

  const paths: string[] = [];
  if (employee.photo_path) paths.push(employee.photo_path as string);
  for (const d of documents ?? []) {
    if (d.file_path) paths.push(d.file_path as string);
  }
  for (const n of notices ?? []) {
    if (n.file_path) paths.push(n.file_path as string);
  }

  // След больничных в журнале — тоже данные ст. 9 о стёртом человеке: старые записи
  // «даты изменены» несли даты болезни до и после, а журнал читает любой член фирмы (116).
  // Снимаем все строки `sick_leave` этого человека по всем локациям компании служебным
  // ключом — у пользователя права удалять из журнала нет (append-only), а гард выше уже
  // пройден. ДО удаления строк: сбой здесь оставляет всё как было, повтор доделает.
  const { error: auditErr } = await admin
    .from("audit_log")
    .delete()
    .in("organization_id", companyOrgIds)
    .eq("entity_type", "sick_leave")
    .eq("payload->>employee_id", employeeId)
    .select("id");
  if (auditErr) {
    console.error("[employee-data] erase: sick leave audit rows:", auditErr.message);
    return { ok: false, error: "errSaveFailed" };
  }

  // Чат фирмы (202): у человека с аккаунтом его сообщения в ЭТОЙ компании —
  // надгробия «erasure» (текст уходит), автор снимается, файлы — из
  // бакета. Без этого стирание прошло бы «успешно», а переписка осталась
  // (прогулка спека чата, Р10). Служебным ключом после гарда выше — стирает и
  // сессия поддержки, у которой прямого членства (а значит, и прав чата) нет.
  // До удаления строки: user_id ещё известен, сбой оставляет всё как было.
  if (employee.user_id) {
    // Компания — головная организация локации сотрудника, прочитанная из базы:
    // id локации база отвергнет (`not_a_company`), а «запасной» id депо стёр бы
    // ничего и отчитался «успешно» (migration-guard 28.09, B2).
    const { data: empOrg, error: orgErr } = await admin
      .from("organizations")
      .select("id, parent_id")
      .eq("id", orgId)
      .maybeSingle();
    if (orgErr || !empOrg) {
      console.error("[employee-data] erase: chat company:", orgErr?.message ?? "not found");
      return { ok: false, error: "errSaveFailed" };
    }
    const companyId = (empOrg.parent_id as string | null) ?? (empOrg.id as string);
    const { data: chatPaths, error: chatErr } = await admin.rpc("chat_erase_user", {
      p_company: companyId,
      p_user: employee.user_id as string,
    });
    if (chatErr) {
      console.error("[employee-data] erase: chat:", chatErr.message);
      return { ok: false, error: "errSaveFailed" };
    }
    const files = ((chatPaths as string[] | null) ?? []).filter((p) => typeof p === "string");
    if (files.length) {
      const { error: rmErr } = await admin.storage.from(STORAGE_BUCKETS.chat).remove(files);
      // Сирот доберёт ночная уборка (chat_orphan_paths): строки вложений уже сняты.
      if (rmErr) console.error("[employee-data] erase: chat files:", rmErr.message);
    }
  }

  // Снимки импорта (106): строка «как было» этого человека — с адресом, Steuer-ID,
  // SV-номером и IBAN — и его документов. Без этого шага номера стёртого оставались
  // в базе, а откат загрузки (30 дней) вернул бы их в карточку поверх обезличивания
  // (вопрос 77, решение владельца 14.11.2026). Последним из общих шагов, прямо перед
  // самой строкой: дальше идут только шаги, которые сами стирают человека. Стой он
  // раньше, сбой чата оставил бы человека нестёртым, а его снимки — уже удалёнными,
  // и откат загрузки молча не вернул бы ему прежние значения (ревью 14.11). Сбой
  // здесь — отказ: повтор стирания доделает.
  const snapshotErr = await eraseImportSnapshotsOf(admin, employeeId);
  if (snapshotErr) {
    console.error("[employee-data] erase: import snapshots:", snapshotErr);
    return { ok: false, error: "errSaveFailed" };
  }

  // Имя текстом у штрафа («как в письме») и у жалобы («по данным заказчика»): карточка
  // станет «Gelöschte Person», а рядом осталось бы настоящее имя (вопрос 82, решение
  // владельца 14.11.2026). Служебным ключом после гарда выше: штрафы и жалобы человека
  // после его переезда лежат и в других локациях фирмы, а права на эти разделы у
  // стирающего админа может не быть. ДО удаления строки: у жалобы ссылка на человека при
  // удалении обнуляется, и потом её уже не найти.
  const namesErr = await eraseNameTextsOf(admin, employeeId);
  if (namesErr) {
    console.error("[employee-data] erase: name texts:", namesErr);
    return { ok: false, error: "errSaveFailed" };
  }

  let mode: "deleted" | "anonymized";

  if (!mustKeepEmployeeRow(counts.map((c) => c.count))) {
    // `.select("id")` обязателен: отказ политики — не ошибка, а ноль строк.
    // Больничные уходят каскадом — триггер журнала их не пишет (глубина > 1).
    const { data: removed, error: delErr } = await supabase
      .from("employees")
      .delete()
      .eq("id", employeeId)
      .eq("organization_id", orgId)
      .select("id");
    if (delErr) return { ok: false, error: explainDbError(delErr) };
    if (!removed?.length) return { ok: false, error: "forbidden" };
    mode = "deleted";
  } else {
    // Больничные — функцией с отметкой «стирание по ст. 17» (186): прямое
    // удаление записало бы в журнал даты болезни стёртого человека — ровно то,
    // что стирание обязано убрать (ночной аудит 27.09, M1).
    const { error: sickErr } = await admin.rpc("sick_leaves_delete_quiet", {
      p_org: orgId,
      p_employee: employeeId,
      p_ids: null,
      p_reason: "dsgvo_erase",
    });
    if (sickErr) return { ok: false, error: explainDbError(sickErr) };
    // Дочерние таблицы — явно: каскад срабатывает только при удалении строки.
    // `employee_ausweis_notices` в списке нет намеренно: у таблицы нет политики на
    // удаление (070, append-only как доказательство вручения), `.delete()`
    // вернул бы ноль строк молча. Строка остаётся — после обезличивания она
    // ссылается на «Gelöschte Person» и никого не называет; файл с именем
    // стирается из бакета ниже.
    // `employee_vacation_years` (214) — отпуск по годам: якоря, ручной перенос.
    for (const table of ["employee_documents", "leaves", "employment_periods", "employee_vacation_years"] as const) {
      // Ноль строк здесь законен (у человека могло не быть отпусков), поэтому
      // по результату не отказываем — но ошибку политики видим и не глотаем.
      const { error } = await supabase
        .from(table)
        .delete()
        .eq("employee_id", employeeId)
        .eq("organization_id", orgId)
        .select("id");
      if (error) return { ok: false, error: explainDbError(error) };
    }
    // Schwerbehinderung (215, ст. 9) — служебным ключом после гарда выше:
    // политика таблицы отрезает провайдера (стирает и сессия поддержки) и
    // админа без hr — ноль строк без ошибки оставил бы данные здоровья
    // стёртого человека. Ошибку видим и не глотаем; ноль строк законен
    // (поле могли не заполнять).
    const { error: healthErr } = await admin
      .from("employee_hr_health")
      .delete()
      .eq("employee_id", employeeId)
      .eq("organization_id", orgId)
      .select("id");
    if (healthErr) return { ok: false, error: explainDbError(healthErr) };
    // Дни курьера FLEX (245) — служебным ключом после гарда выше: права delete
    // на таблицу у authenticated нет вовсе (история append-only), и запрос
    // пользователя упал бы отказом. Заметки дня — свободный текст о человеке,
    // оставлять их при стирании нельзя; каскад срабатывает только при удалении
    // строки. Ошибку видим и не глотаем; ноль строк законен (курьером не был).
    const { error: courierErr } = await admin
      .from("courier_day_entries")
      .delete()
      .eq("employee_id", employeeId)
      .eq("organization_id", orgId)
      .select("id");
    if (courierErr) return { ok: false, error: explainDbError(courierErr) };
    // Ставки и настройка «учёт ведётся» (232) — условия договора, уходят вместе с
    // человеком (спек § 5.1). У authenticated на них нет права удаления, а триггер
    // ставок append-only: единственный путь — функция, доступная одному
    // service_role. Сотрудник уже проверен гардом выше (из этой организации).
    const { error: payErr } = await admin.rpc("worktime_erase_employee_pay", { p_employee: employeeId });
    if (payErr) {
      console.error("[employee-data] erase: pay terms", payErr.message);
      return { ok: false, error: "errSaveFailed" };
    }
    const { data: scrubbed, error: updErr } = await supabase
      .from("employees")
      .update(erasedEmployeePatch(session.userId, new Date().toISOString()))
      .eq("id", employeeId)
      .eq("organization_id", orgId)
      .select("id");
    if (updErr) return { ok: false, error: explainDbError(updErr) };
    if (!scrubbed?.length) return { ok: false, error: "forbidden" };
    mode = "anonymized";
  }

  // Файлы — best-effort, ошибка не валит операцию: строки уже стёрты.
  // По путям строк — пользовательским клиентом, как раньше (своя локация); всё,
  // что в папках человека, — служебным ключом под КАЖДОЙ локацией компании:
  // после переезда документы, фото и сканы лежат под старым депо, а файл,
  // выбранный в форме и не сохранённый, — без строки (сирота).
  if (paths.length > 0) {
    await supabase.storage.from(STORAGE_BUCKETS.documents).remove(paths);
  }
  for (const folder of employeeFolders(companyOrgIds, employeeId)) {
    const { data: files } = await admin.storage.from(STORAGE_BUCKETS.documents).list(folder, { limit: 1000 });
    const names = (files ?? []).map((f) => `${folder}/${f.name}`);
    if (names.length) await admin.storage.from(STORAGE_BUCKETS.documents).remove(names);
  }

  revalidatePath("/employees");
  return { ok: true, mode, ...(accountLeftOpen ? { accountLeftOpen } : {}) };
}
