// Импорт-анализ файла: guard → лимит ИИ → Claude → учёт вызова и токенов.
// Любой вызов ИИ (Vision, импорт) проходит через квоту организации.
import { analyzeRefusalCode } from "@/lib/import/access-state";
import { canEditModule, getSessionContext, hasOrgContext, hasAiAccess, hasAiConsent } from "@/lib/auth/session";
import { readAll } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import { detectKind, extract } from "@/lib/import/extract";
import { parseTemplateWorkbook, type TemplateParse } from "@/lib/import/template-parse";
import { applyCatalogSpelling, listVehicleCatalog } from "@/lib/import/catalog";
import { normalizeMakeModel } from "@/lib/fleet/make-normalize";
import { clearableColumns, pruneCleared } from "@/lib/import/clearing";
import { analyze } from "@/lib/import/ai";
import { aiOrgStatus } from "@/lib/ai/client";
import { IMPORT_HINTS, type ImportHint } from "@/lib/import/schema";
import { getUsageStatus } from "@/lib/ai/usage-server";
import {
  countUntouched,
  markDuplicates,
  normRef,
  type ExistingData,
} from "@/lib/import/duplicates";
import { markMissing } from "@/lib/import/completeness";
import { damageKeysOf, type DamageMarkRef } from "@/lib/import/damage-keys";
import { nameRefKeys } from "@/lib/import/name-keys";
import { EMPLOYEE_CARD_SELECT, type EmployeeCard } from "@/lib/import/employee-fill";
import type { AnalyzeResult } from "@/lib/import/schema";
import { logAiUsage } from "@/lib/ai/usage-log";
import type { ImportSheet } from "@/types/database";
import { planInventoryRows, planNote } from "@/lib/import/inventory-rows";
import { loadInventoryContext } from "@/lib/import/inventory-server";
import { planFineRows, planNote as planFineNote } from "@/lib/import/fines-rows";
import { loadFinesContext } from "@/lib/import/fines-server";
import { runSheetFor, type RunSection } from "@/lib/import/run-sheet";

// Существующие данные организации для разметки дублей в предпросмотре.
async function loadExisting(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
): Promise<ExistingData> {
  const [vehicles, employees, leaves, marks, cards] = await Promise.all([
    supabase.from("vehicles").select("id, plate_number, fleet_number").eq("organization_id", orgId),
    // Карточки целиком по полям, которые файл может дописать (employee-fill.ts):
    // по ним предпросмотр показывает, что строка дополнит, а не «дубль».
    readAll<EmployeeCard>((from, to) =>
      supabase
        .from("employees")
        .select(EMPLOYEE_CARD_SELECT)
        .eq("organization_id", orgId)
        .order("id")
        .range(from, to) as unknown as PromiseLike<{ data: EmployeeCard[] | null; error: { message: string } | null }>,
    ),
    readAll((from, to) =>
      supabase
        .from("leaves")
        .select("employee_id, starts_on")
        .eq("organization_id", orgId)
        .order("id")
        .range(from, to),
    ),
    // Метки страницами и сразу с машиной через осмотр: без `.range` PostgREST молча
    // обрезал выборку на тысяче, а второй `.in()` по всем осмотрам фирмы падал с 414
    // (17.11.2026) — уже внесённые повреждения выглядели новыми, и импорт плодил дубли.
    readAll<DamageMarkRef>((from, to) =>
      supabase
        .from("vehicle_damage_marks")
        .select("comment, inspection:vehicle_damage_inspections!inner(vehicle_id)")
        .eq("organization_id", orgId)
        .order("id")
        .range(from, to) as unknown as PromiseLike<{ data: DamageMarkRef[] | null; error: { message: string } | null }>,
    ),
    supabase.from("fuel_cards").select("id, card_number").eq("organization_id", orgId),
  ]);

  // Не прочитали сотрудников — нельзя отличить нового человека от заведённого:
  // предпросмотр показал бы всех «новыми», и запись завела бы вторые карточки.
  // Лучше честный отказ предпросмотра, чем предпросмотр, который врёт.
  if (employees.error) throw new Error(`employees read failed: ${employees.error.message}`);
  // То же для машин, карт и меток: пустой список = «всё новое» и дубли при записи.
  if (vehicles.error) throw new Error(`vehicles read failed: ${vehicles.error.message}`);
  if (cards.error) throw new Error(`fuel_cards read failed: ${cards.error.message}`);
  if (marks.error) throw new Error(`vehicle_damage_marks read failed: ${marks.error.message}`);
  const vehicleRefs = new Set<string>();
  const vehicleIdByRef = new Map<string, string>();
  for (const v of vehicles.data ?? []) {
    for (const ref of [v.plate_number, v.fleet_number]) {
      if (ref) {
        vehicleRefs.add(normRef(ref));
        vehicleIdByRef.set(normRef(ref), v.id);
      }
    }
  }
  const employeeRefs = new Set<string>();
  const employeeIdByRef = new Map<string, string>();
  for (const e of employees.data ?? []) {
    // Имя — в обоих порядках слов («Nowak Agnieszka» из файла тоже находится).
    for (const ref of [...nameRefKeys(e.full_name), ...(e.employee_code ? [normRef(e.employee_code)] : [])]) {
      employeeRefs.add(ref);
      employeeIdByRef.set(ref, e.id);
    }
  }

  const damageKeys = damageKeysOf(marks.data);

  return {
    vehicleRefs,
    vehicleIdByRef,
    employeeRefs,
    employeeIdByRef,
    leaveKeys: new Set(
      (leaves.data ?? []).map((l) => `${l.employee_id}:${l.starts_on}`),
    ),
    damageKeys,
    employeeCards: employees.data ?? [],
    cardNumbers: new Set((cards.data ?? []).map((c) => normRef(c.card_number ?? ""))),
    // Идентификаторы своих записей: строка, вернувшаяся из нашей выгрузки,
    // должна обновиться, а чужой идентификатор — не сработать вовсе.
    recordIds: {
      employees: new Set((employees.data ?? []).map((e) => e.id)),
      vehicles: new Set((vehicles.data ?? []).map((v) => v.id)),
      cards: new Set((cards.data ?? []).map((c) => c.id)),
    },
  };
}


/**
 * Текущие значения очищаемых колонок для строк, вернувшихся из нашей выгрузки.
 * Нужны, чтобы «будет стёрто» в предпросмотре считалось по тому, что реально
 * заполнено, а не по каждой пустой ячейке файла.
 */
/** Идентификаторов в одном `in(...)`: та же граница, что в откате импорта. */
const ID_CHUNK = 100;

async function loadClearable(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  result: AnalyzeResult,
): Promise<void> {
  const TABLES = {
    employees: "employees",
    vehicles: "vehicles",
    cards: "fuel_cards",
  } as const;

  for (const sheet of ["employees", "vehicles", "cards"] as const) {
    const rows = result[sheet] as { record_id?: string; cleared?: string[] }[];
    const ids = [...new Set(rows.filter((r) => r.cleared?.length && r.record_id).map((r) => r.record_id!))];
    if (!ids.length) continue;
    // Имена колонок берём из словаря очистки — лишнего из базы не тянем.
    const columns = clearableColumns(sheet);
    // В базе гарантия ТО зовётся иначе, чем колонка файла.
    const dbColumns = columns.map((c) => (c === "warranty_until" ? "warranty_expires_at" : c));
    // Пачками по 100: длинный список в `in(...)` не влезает в строку запроса,
    // и с 202 идентификаторов шлюз отвечал 414. Ошибка при этом глоталась,
    // `current` оставался пустым, и `pruneCleared` снимал пометку «стереть» со
    // ВСЕХ строк — очистка полей через пустую ячейку молча не срабатывала на
    // любом файле от двухсот строк. Теперь ошибка поднимается наверх: сломанный
    // предпросмотр лучше предпросмотра, который врёт.
    const rowsById: Record<string, unknown>[] = [];
    for (let i = 0; i < ids.length; i += ID_CHUNK) {
      const { data, error } = await supabase
        .from(TABLES[sheet])
        .select(["id", ...dbColumns].join(", "))
        .eq("organization_id", orgId)
        .in("id", ids.slice(i, i + ID_CHUNK));
      if (error) throw new Error(`preview_failed: ${error.message}`);
      rowsById.push(...((data ?? []) as unknown as Record<string, unknown>[]));
    }
    const current = new Map<string, Record<string, unknown>>(
      rowsById.map((row) => [String(row.id), { ...row, warranty_until: row.warranty_expires_at }]),
    );
    pruneCleared(rows, current);
  }
}

/**
 * Наш шаблон разбираем без ИИ. Условие строгое: КАЖДЫЙ файл загрузки должен
 * быть нашим шаблоном. Смешанную загрузку отдаём ИИ целиком — иначе часть
 * данных молча потерялась бы.
 */
async function parseTemplates(
  files: File[],
  buffers: Buffer[],
): Promise<TemplateParse | null> {
  const parsed: TemplateParse[] = [];
  for (const [i, file] of files.entries()) {
    if (detectKind(file.name, file.type) !== "excel") return null;
    const one = await parseTemplateWorkbook(buffers[i]).catch(() => null);
    if (!one) return null;
    parsed.push(one);
  }
  if (!parsed.length) return null;
  return parsed.reduce((acc, p) => ({
    version: acc.version || p.version,
    issues: [...acc.issues, ...p.issues],
    result: {
      ...acc.result,
      vehicles: [...acc.result.vehicles, ...p.result.vehicles],
      employees: [...acc.result.employees, ...p.result.employees],
      cards: [...acc.result.cards, ...p.result.cards],
      inventory: [...acc.result.inventory, ...p.result.inventory],
      fines: [...acc.result.fines, ...p.result.fines],
    },
  }));
}


/**
 * Завести загрузку в архиве и положить исходник в бакет.
 *
 * Делается ДО записи в базу и только на успешном разборе: файл, который не
 * разобрался, в архиве не нужен — он не менял данные.
 *
 * Промах архива НЕ отменяет импорт: человек пришёл загрузить данные, а не
 * заполнить журнал. Но тогда возвращается null, и откат по этой загрузке
 * будет недоступен — врать про эту возможность нельзя.
 */
async function startRun(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  userId: string,
  files: File[],
  buffers: Buffer[],
  sheet: ImportSheet,
  /**
   * Класть ли исходник. Нет — загрузка заводится без файла: откат есть, а
   * листы, которые человек не вправе писать, не лягут в папку его листа
   * (run-sheet.ts).
   */
  storeFile = true,
): Promise<string | null> {
  try {
    const file = files[0];
    // Идентификатор загрузки заводим здесь, а не ждём от базы: путь в бакете
    // содержит его, а файл кладётся ДО записи в базу — если запись упадёт,
    // исходник всё равно останется, и будет что разбирать. Дописать путь
    // потом нельзя: прямой UPDATE по загрузкам отозван (миграция 110), и
    // отозван намеренно — им переписывали отметки об откате.
    const runId = crypto.randomUUID();
    const safeName = file.name.replace(/[^\w.\-]+/g, "_").slice(-80);
    // Путь: <org>/<лист>/<id загрузки>/<имя> — лист в пути не для красоты, по
    // нему политика бакета проверяет право, не заглядывая в таблицу. Форму
    // пути сторожит и check-constraint на самой таблице.
    const path = `${orgId}/${sheet}/${runId}/${safeName}`;
    const up = storeFile
      ? await supabase.storage
          .from("imports")
          .upload(path, buffers[0], { contentType: file.type || "application/octet-stream" })
      : { error: { message: "not stored" } };

    const { error } = await supabase.from("import_runs").insert({
      id: runId,
      organization_id: orgId,
      uploaded_by: userId,
      sheet,
      file_name: files.map((f) => f.name).join(", ").slice(0, 300),
      // Файл не залился — строку всё равно заводим: снимки строк и откат от
      // исходника не зависят, а потерять возможность откатить из-за сбоя
      // хранилища было бы хуже, чем остаться без файла.
      file_path: up.error ? "" : path,
      file_size: buffers.reduce((n, b) => n + b.length, 0),
    });
    if (error) return null;
    return runId;
  } catch {
    return null;
  }
}

// Большие/многофайловые импорты на Opus могут думать дольше минуты.
export const maxDuration = 300;

export async function POST(req: Request) {
  const session = await getSessionContext();
  // Право на ЗАПИСЬ, а не на просмотр: разбор файла заводит строку загрузки и
  // кладёт исходник в наше хранилище, и организация в режиме только-чтения по
  // подписке делать этого не должна (canEditModule включает биллинг-гейт).
  // `hr` здесь наравне с автопарком: кадровый файл грузит кадровик.
  // «Инвентарь» (225) — свой лист шаблона: кто ведёт только инвентарь, грузит
  // свой файл без автопарка и кадров.
  if (
    !hasOrgContext(session) ||
    (!canEditModule(session, "fleet") &&
      !canEditModule(session, "fuel") &&
      !canEditModule(session, "hr") &&
      !canEditModule(session, "inventory") &&
      !canEditModule(session, "incidents"))
  ) {
    return Response.json({ error: analyzeRefusalCode(session) }, { status: 403 });
  }
  const orgId = session.organization.id;

  const form = await req.formData();
  const files = form.getAll("file").filter((f): f is File => f instanceof File);
  // «Что в файле» — выбор человека; чужое значение молча игнорируем как «определить самому».
  const hintRaw = String(form.get("hint") ?? "");
  const hint = (IMPORT_HINTS as readonly string[]).includes(hintRaw) ? (hintRaw as ImportHint) : null;
  if (files.length === 0) {
    return Response.json({ error: "no_file" }, { status: 400 });
  }
  // Границы запроса: до 10 файлов и ~20 МБ суммарно за один анализ.
  if (files.length > 10 || files.reduce((s, f) => s + f.size, 0) > 20 * 1024 * 1024) {
    return Response.json({ error: "too_large" }, { status: 413 });
  }
  for (const file of files) {
    if (detectKind(file.name, file.type) === "unsupported") {
      return Response.json({ error: "unsupported", detail: file.name }, { status: 415 });
    }
  }

  const buffers = await Promise.all(
    files.map(async (file) => Buffer.from(await file.arrayBuffer())),
  );

  // Шаблонная дорога: структура известна, ИИ, квота и настройка ключа не нужны.
  const template = await parseTemplates(files, buffers);
  if (template) {
    const supabase = await createClient();
    // Написание марок подтягиваем к справочнику ДО предпросмотра: человек должен
    // видеть ровно то, что уйдёт в базу.
    template.result.vehicles = applyCatalogSpelling(
      template.result.vehicles,
      await listVehicleCatalog(supabase),
    ).map((v) => {
      // Та же нормализация, что при записи (vehicleValues / importVehiclesSection):
      // «MB Sprinter» в предпросмотре уже как Mercedes-Benz + Sprinter.
      const mm = normalizeMakeModel(v.make, v.model);
      const make = v.make ? mm.make : v.make;
      const model = mm.model || v.model;
      return make === v.make && model === v.model ? v : { ...v, make, model };
    });
    let existing: ExistingData;
    try {
      existing = await loadExisting(supabase, orgId);
    } catch (e) {
      console.error("[import analyze] existing load failed:", e);
      return Response.json({ error: "preview_failed" }, { status: 502 });
    }
    const result = markMissing(markDuplicates(template.result, existing));
    // Только после разметки дублей известно, какой record_id признан своим.
    try {
      await loadClearable(supabase, orgId, result);
    } catch (e) {
      console.error("[import analyze] clearable load failed:", e);
      return Response.json({ error: "preview_failed" }, { status: 502 });
    }
    // «Инвентарь»: что будет с каждой строкой — создать, обновить или ошибка
    // (номер занят в фирме в невидимом месте, место без локации, повтор в файле,
    // непонятный вид…). Тот же план повторит запись — здесь он только для глаз.
    // Вещи и места — фирмы (головная организация), загрузка — этой локации. Без
    // права на раздел строки показываются «нет прав», план не строим.
    if (result.inventory.length && canEditModule(session, "inventory")) {
      try {
        const ctx = await loadInventoryContext(supabase, session, result.inventory);
        const plan = planInventoryRows(result.inventory, ctx);
        result.inventory = result.inventory.map((row, i) => ({ ...row, plan: planNote(plan[i]) }));
      } catch (e) {
        console.error("[import analyze] inventory plan failed:", e);
        return Response.json({ error: "preview_failed" }, { status: 502 });
      }
    }
    // «Bußgelder»: что будет с каждой строкой (создать / пропустить / слить). Тот же
    // план пересчитает запись; здесь он только для глаз.
    if (result.fines.length && canEditModule(session, "incidents")) {
      try {
        const plan = planFineRows(result.fines, await loadFinesContext(supabase, session));
        result.fines = result.fines.map((row, i) => ({ ...row, plan: planFineNote(plan[i]) }));
      } catch (e) {
        console.error("[import analyze] fines plan failed:", e);
        return Response.json({ error: "preview_failed" }, { status: 502 });
      }
    }
    // Лист загрузки — по листам, которые человек вправе ПИСАТЬ (их и запишет
    // importAll), а не по содержимому файла: иначе кадровик с выгрузкой админа,
    // где есть Inventar, терял бы откат своих строк (разбор 06.10, I1/I2).
    const present = (["cards", "employees", "fines", "inventory", "vehicles"] as RunSection[]).filter(
      (s) => result[s].length > 0,
    );
    const run = runSheetFor(present, (module) => canEditModule(session, module));
    const runId = run.sheet
      ? await startRun(supabase, orgId, session.userId, files, buffers, run.sheet, run.storeFile)
      : null;
    // Инвентарь без отката не импортируем (спек 6.1): архив не завёлся — говорим
    // сразу, а не после того, как человек разберёт предпросмотр. Только тому,
    // кто инвентарь и пишет: у остальных эти строки importAll всё равно отклонит.
    if (result.inventory.length && canEditModule(session, "inventory") && !runId) {
      return Response.json({ error: "import_archive_failed" }, { status: 409 });
    }
    if (result.fines.length && canEditModule(session, "incidents") && !runId) {
      return Response.json({ error: "import_archive_failed" }, { status: 409 });
    }
    return Response.json({
      ...result,
      issues: template.issues,
      // Записи, которых в вернувшемся файле нет: не удаляем, но предупреждаем.
      untouched: countUntouched(template.result, existing),
      source: "template",
      runId,
    });
  }

  // Чужой файл — дальше по прежней дороге, к ИИ: права, ключ, квота. ИИ
  // раскладывает только по автопарку и кадрам: кому открыт лишь «Инвентарь»
  // или «Топливо», для того есть только шаблон (разбор 06.10, M4). Месячное
  // топливо из чужих файлов больше не заводится (спек 2026-10-11, § 5) —
  // заправки приходят выпиской провайдера, карты — листом шаблона.
  if (!canEditModule(session, "fleet") && !canEditModule(session, "hr")) {
    return Response.json({ error: analyzeRefusalCode(session) }, { status: 403 });
  }
  if (!hasAiAccess(session)) {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }
  // Выключатель фирмы (216) — своей причиной: «нет ключа» отправлял бы в поддержку (/qa 03.10).
  const aiStatus = await aiOrgStatus(orgId);
  if (aiStatus === "off") return Response.json({ error: "ai_disabled" }, { status: 403 });
  if (aiStatus !== "ready") {
    return Response.json({ error: "not_configured" }, { status: 503 });
  }
  // Согласие человека (272) — только на ветке ИИ и после выключателя фирмы: шаблон выше
  // читается без него, а фирме с выключенным ИИ согласие не нужно (/qa 19.10). Клиент
  // заранее не знает, шаблон ли это, и спрашивает по этому ответу (server-first).
  if (!hasAiConsent(session)) return Response.json({ error: "aiConsentRequired" }, { status: 403 });
  let usage;
  try {
    usage = await getUsageStatus(orgId);
  } catch {
    // fail closed: не можем прочитать квоту — ИИ не зовём
    return Response.json({ error: "usage_unavailable" }, { status: 503 });
  }
  if (usage.status === "blocked") {
    return Response.json({ error: "ai_limit_reached", usage }, { status: 429 });
  }

  try {
    const parts = await Promise.all(
      files.map(async (file, i) =>
        extract(buffers[i], detectKind(file.name, file.type), file.name, file.type),
      ),
    );
    const { tokens, model, ...rawResult } = await analyze(parts, orgId, hint);
    // Подсказка — не пожелание, а граница: что модель всё же положила в другие
    // корзины, в предпросмотр не попадает — иначе из отпускного файла заводились бы «сотрудники».
    if (hint) {
      for (const section of ["vehicles", "employees", "cards", "leaves", "damages"] as const) {
        if (section !== hint) rawResult[section] = [];
      }
    }
    logAiUsage({
      feature: "import",
      model,
      inputTokens: tokens.inputTokens,
      outputTokens: tokens.outputTokens,
      cacheReadTokens: tokens.cacheReadTokens,
      cacheCreationTokens: tokens.cacheCreationTokens,
    });

    // Разметка дублей: что уже есть в базе — бейдж в предпросмотре.
    const supabase = await createClient();
    // Расход ИИ учитываем ДО разметки: токены уже потрачены, и отказ чтения
    // существующих записей не должен оставить их неучтёнными.
    const { error: rpcError } = await supabase.rpc("increment_ai_usage", {
      org_id: orgId,
      in_tokens: tokens.inputTokens,
      out_tokens: tokens.outputTokens,
      feature: "import",
      model,
      cache_read_tokens: tokens.cacheReadTokens,
      cache_creation_tokens: tokens.cacheCreationTokens,
    });
    if (rpcError) {
      console.error("increment_ai_usage failed:", rpcError.message);
    }

    let existing: ExistingData;
    try {
      existing = await loadExisting(supabase, orgId);
    } catch (e) {
      console.error("[import analyze] existing load failed:", e);
      return Response.json({ error: "preview_failed" }, { status: 502 });
    }
    const result = markMissing(markDuplicates(rawResult, existing));

    return Response.json(result);
  } catch (e) {
    // В серверный лог — точная причина (ответ Anthropic и т.п.) для диагностики
    console.error("[import/analyze] failed:", e);
    // Клиенту — только код; текст ошибки (в т.ч. ответ Anthropic) в теле не отдаём.
    return Response.json({ error: "analyze_failed" }, { status: 500 });
  }
}
