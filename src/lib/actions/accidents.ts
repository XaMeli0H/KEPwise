// src/lib/actions/accidents.ts — ДТП (Unfallbericht), раздел «ДТП и штрафы».
//
// Три правила держат этот файл — те же, что у штрафов, плюс четвёртое:
//   • статус НЕ хранится, он выводится из дат (accidentStatus);
//   • ДТП НЕ УДАЛЯЕТСЯ, ошибка помечается с причиной (страж в 164);
//   • всё, от чего зависит логика, проверяется по числу строк (.select("id"));
//   • КАЖДЫЙ ШАГ СОХРАНЯЕТСЯ ОТДЕЛЬНО (спек § 5.2): человек стоит на обочине,
//     связь рвётся, и «сохранить всё в конце» здесь означает «потерять всё».
//
// ПЕРСОНАЛЬНЫЕ ДАННЫЕ ТРЕТЬИХ ЛИЦ (спек, ПДн). Поля второй стороны и свидетели
// — данные людей, которые в фирме не работают. Поэтому:
//   • в audit_log уходит только ФАКТ правки («accident_party_changed»), без
//     значений: журнал читает любой член фирмы (116:141-144);
//   • в trackAction уходит только имя действия — так устроен весь движок
//     (src/lib/activity/privacy.test.ts сторожит это);
//   • длина полей ограничена MAX_TEXT: хранить «анкету» второй стороны мы не
//     собирались, и разрастись она не должна.
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { OrgSessionContext } from "@/lib/auth/session";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { parseSignatureDataUrl } from "@/lib/fleet/damage-sessions";
import { parseAmount } from "@/lib/insurance/amount";
import { recordAuditEvent } from "@/lib/audit/log";
import { trackAction } from "@/lib/activity/track-server";
import { dateIn, todayIn } from "@/lib/i18n/datetime";
import { coordPair, dateOrNull, driverSourceOf, momentToUtcIso } from "@/lib/incidents/form-input";
import {
  assertOwnEmployee,
  assertOwnVehicle,
  incidentsPolicies,
  suggestDriverAt,
  requireIncidentsEdit,
  requireIncidentsRead,
} from "@/lib/incidents/lookup-server";
import { suggestAccidentPolicy } from "@/lib/incidents/insurer";
import { damageStepDone, type DamageStep } from "@/lib/incidents/accident-signatures";
import { buildUnfallberichtFile } from "@/lib/reports/unfallbericht/build-server";
import type { DriverSuggestion } from "@/lib/incidents/suggest";
import type {
  AccidentFault,
  AccidentSignatureRole,
  FineDriverSource,
  Witness,
} from "@/types/database";

const MAX_NOTE = 2000;
const MAX_TEXT = 200;
/** Свидетелей в бланке две строки; десяти хватит с запасом, а «анкету» мы не храним. */
const MAX_WITNESSES = 10;
const FAULTS: AccidentFault[] = ["ours", "third_party", "unknown"];
const DRIVER_SOURCES: FineDriverSource[] = ["plan", "assignment", "current", "manual"];
const DATE_FIELDS = ["insurer_reported_on", "settled_on"] as const;

type Db = Awaited<ReturnType<typeof createClient>>;
type AccidentDateField = (typeof DATE_FIELDS)[number];

/** Строка ДТП, какой её видят поблочные правки: своя фирма и не помечена ошибочной. */
interface LiveAccident {
  id: string;
  vehicle_id: string;
  driver_id: string | null;
  voided_at: string | null;
}

/**
 * Карточки водителей — поимённо, а не одним `/employees`: лента истории человека
 * с 20.09 показывает его ДТП, и без пересбора его карточка остаётся в клиентском
 * кэше роутера старой. Водителей может быть двое — при смене человека устаревают
 * обе карточки.
 */
function revalidateAccident(id: string, vehicleId?: string | null, ...driverIds: (string | null)[]) {
  revalidatePath("/incidents/accidents");
  revalidatePath(`/incidents/accidents/${id}`);
  if (vehicleId) revalidatePath(`/fleet/${vehicleId}`);
  for (const driverId of new Set(driverIds.filter(Boolean))) {
    revalidatePath(`/employees/${driverId}`);
  }
}

/**
 * ДТП своей фирмы, пригодное к правке.
 *
 * Два отказа, и оба объяснимы словами: строки нет (чужая фирма или опечатка в
 * ссылке) и «помечено ошибочным» — по такому ДТП уже мог уйти документ страховой,
 * и правка задним числом рассинхронила бы переписку с записью.
 */
async function liveAccident(supabase: Db, orgId: string, id: string): Promise<LiveAccident> {
  const { data } = await supabase
    .from("accidents")
    .select("id, vehicle_id, driver_id, voided_at")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!data) throw new ActionError("accident_not_found");
  const row = data as unknown as LiveAccident;
  if (row.voided_at) throw new ActionError("accident_voided");
  return row;
}

/**
 * Один блок экрана — одна запись. Отдаёт строку до правки: из неё берутся машина
 * и водитель для пересбора экранов.
 *
 * `.is("voided_at", null)` рядом с проверкой выше не лишний: между чтением и
 * записью соседняя вкладка могла пометить ДТП ошибочным, и правка легла бы
 * поверх уже закрытой записи.
 */
async function saveBlock(
  session: OrgSessionContext,
  id: string,
  patch: Record<string, unknown>,
): Promise<LiveAccident> {
  const orgId = session.organization.id;
  const supabase = await createClient();
  const before = await liveAccident(supabase, orgId, id);
  const { data, error } = await supabase
    .from("accidents")
    .update(patch)
    .eq("id", id)
    .eq("organization_id", orgId)
    .is("voided_at", null)
    .select("id");
  if (error) throw new Error(error.message);
  if (!data?.length) throw new ActionError("accident_not_found");
  return before;
}

/**
 * Шаг «Повреждения» одним запросом: сколько актов привязано к этому ДТП и стоит
 * ли отметка «своих повреждений нет».
 *
 * Запрос один и по своей организации: строка ДТП фильтруется `organization_id`
 * сессии, а связи приезжают вложением по внешнему ключу — читать их отдельной
 * выборкой значило бы дважды спрашивать одно и то же и рисковать разойтись.
 * Состояние НИГДЕ не кэшируется: отвязали последний акт — шаг снова открыт сам,
 * писать для этого нечего.
 */
async function damageStep(supabase: Db, orgId: string, accidentId: string): Promise<DamageStep> {
  const { data, error } = await supabase
    .from("accidents")
    .select("no_own_damage_at, acts:accident_damage_inspections(id)")
    .eq("id", accidentId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new ActionError("accident_not_found");
  const row = data as unknown as {
    no_own_damage_at: string | null;
    acts: { id: string }[] | null;
  };
  return { linkedActs: row.acts?.length ?? 0, noOwnDamage: Boolean(row.no_own_damage_at) };
}

/**
 * Шаг «Повреждения» обязателен (решение владельца 20.09): без акта и без явного
 * «своих повреждений нет» ни подписи, ни бланк не идут. Правило одно —
 * `damageStepDone` из accident-signatures, чтобы экран и сервер не разошлись.
 */
async function assertDamageStepDone(supabase: Db, orgId: string, accidentId: string) {
  if (!damageStepDone(await damageStep(supabase, orgId, accidentId))) {
    throw new ActionError("accNeedDamageStep");
  }
}

/**
 * Страж 164 `accident_link_same_org()` говорит кодом, а не текстом. Сработать он
 * не должен вовсе — каждый запрос здесь сам фильтрует по организации сессии, —
 * но если сработает, человек обязан увидеть причину, а не «Ошибка».
 */
function throwDbError(message: string): never {
  if (message.includes("accident_cross_org")) throw new ActionError("accident_cross_org");
  if (message.includes("accident_not_deletable")) throw new ActionError("accident_not_deletable");
  throw new Error(message);
}

/**
 * Первый шаг потока «на месте»: машина + момент, и строка уже в базе.
 *
 * Место, вторая сторона и описание НЕ обязательны здесь намеренно. Человек
 * стоит на дороге, и отказ «заполните место» на первом экране означает, что
 * через минуту он бросит телефон и запишет всё на бумагу — то есть ровно то,
 * от чего уходили.
 *
 * Водитель подставляется тем же правилом 3.2, что у штрафа: одно на продукт.
 */
export async function createAccident(form: FormData): Promise<string> {
  const session = await requireIncidentsEdit();
  const orgId = session.organization.id;
  const tz = session.organization.timezone;
  const vehicleId = String(form.get("vehicle_id") ?? "").trim();
  if (!vehicleId) throw new ActionError("vehicle_required");
  await assertOwnVehicle(orgId, vehicleId);
  const occurredAt = momentToUtcIso(String(form.get("occurred_at") ?? ""), tz);

  const driverId = String(form.get("driver_id") ?? "").trim() || null;
  if (driverId) await assertOwnEmployee(orgId, driverId);
  const source = driverId ? driverSourceOf(form) : null;
  const { lat, lng } = coordPair(form);

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("accidents")
    .insert({
      organization_id: orgId,
      vehicle_id: vehicleId,
      occurred_at: occurredAt,
      driver_id: driverId,
      driver_source: source,
      location_text: String(form.get("location_text") ?? "").trim().slice(0, MAX_TEXT),
      lat,
      lng,
      created_by: session.userId,
    })
    .select("id");
  if (error) throwDbError(error.message);
  const id = data?.[0]?.id as string | undefined;
  if (!id) throw new ActionError("notSaved");
  await trackAction(session, "createAccident", "ok");
  revalidatePath("/incidents/accidents");
  revalidatePath(`/fleet/${vehicleId}`);
  // Карточка водителя устарела в ту же секунду: в его ленте истории появилась
  // строка, которой там не было.
  if (driverId) revalidatePath(`/employees/${driverId}`);
  return id;
}

/** Место: текст и координаты с телефона. Одна координата без второй — отказ. */
export async function updateAccidentPlace(id: string, form: FormData) {
  const session = await requireIncidentsEdit();
  const { lat, lng } = coordPair(form);
  const before = await saveBlock(session, id, {
    location_text: String(form.get("location_text") ?? "").trim().slice(0, MAX_TEXT),
    lat,
    lng,
  });
  await trackAction(session, "updateAccident", "ok");
  revalidateAccident(id, before.vehicle_id, before.driver_id);
}

/**
 * Вторая сторона — ПЕРСОНАЛЬНЫЕ ДАННЫЕ ПОСТОРОННЕГО ЧЕЛОВЕКА (ст. 6(1)(f)
 * DSGVO). Шесть полей, каждое режется MAX_TEXT.
 */
export async function updateAccidentParty(id: string, form: FormData) {
  const session = await requireIncidentsEdit();
  const orgId = session.organization.id;
  const text = (name: string) => String(form.get(name) ?? "").trim().slice(0, MAX_TEXT);
  const before = await saveBlock(session, id, {
    other_name: text("other_name"),
    other_address: text("other_address"),
    other_insurer: text("other_insurer"),
    other_policy_number: text("other_policy_number"),
    other_make: text("other_make"),
    other_plate: text("other_plate"),
  });
  // Значения в журнал НЕ кладём: имя и адрес второй стороны — персональные
  // данные постороннего человека, а audit_log читает любой член фирмы
  // (116:141-144). Факта правки хватает, чтобы спор «кто это вписал» решался.
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "accident",
    entityId: id,
    action: "accident_party_changed",
    payload: {},
  });
  await trackAction(session, "updateAccident", "ok");
  revalidateAccident(id, before.vehicle_id, before.driver_id);
}

/**
 * Свидетели. Форму массива проверяем РУКАМИ: `jsonb` примет что угодно, а
 * констрейнт 164 сторожит только тип «массив» — объект с тысячей полей прошёл
 * бы и его. ПДн третьих лиц: значения в журнал не идут, длина режется.
 */
export async function updateAccidentWitnesses(id: string, witnesses: Witness[]) {
  const session = await requireIncidentsEdit();
  const orgId = session.organization.id;
  if (!Array.isArray(witnesses)) throw new ActionError("invalid_field");
  const clean = witnesses
    .map((w) => ({
      name: String((w as Witness | undefined)?.name ?? "").trim().slice(0, MAX_TEXT),
      contact: String((w as Witness | undefined)?.contact ?? "").trim().slice(0, MAX_TEXT),
    }))
    // Пустая строка — след нажатой и не заполненной кнопки «добавить», а не свидетель.
    .filter((w) => w.name || w.contact);
  if (clean.length > MAX_WITNESSES) throw new ActionError("too_many_witnesses");

  const before = await saveBlock(session, id, { witnesses: clean });
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "accident",
    entityId: id,
    action: "accident_party_changed",
    payload: {}, // ПДн свидетеля в журнал не попадает — см. шапку файла
  });
  await trackAction(session, "updateAccident", "ok");
  revalidateAccident(id, before.vehicle_id, before.driver_id);
}

/**
 * Обстоятельства: описание и полиция.
 *
 * Номер дела без вызова полиции — след ошибки ввода, а не факт: то же держит
 * констрейнт `accidents_police_case`, но объяснить это человеку должны мы.
 */
export async function updateAccidentCircumstances(id: string, form: FormData) {
  const session = await requireIncidentsEdit();
  const policeCalled = String(form.get("police_called") ?? "") === "1";
  const caseNumber = String(form.get("police_case_number") ?? "").trim().slice(0, MAX_TEXT);
  if (caseNumber && !policeCalled) throw new ActionError("police_case_without_police");

  const before = await saveBlock(session, id, {
    description: String(form.get("description") ?? "").trim().slice(0, MAX_NOTE),
    police_called: policeCalled,
    police_case_number: caseNumber,
  });
  await trackAction(session, "updateAccident", "ok");
  revalidateAccident(id, before.vehicle_id, before.driver_id);
}

/**
 * Водитель. В отличие от штрафа, «не установлен» здесь не бывает: кто-то же вёл
 * машину, и пустой водитель — временное состояние первого шага, а не исход.
 */
export async function setAccidentDriver(
  id: string,
  employeeId: string | null,
  source: FineDriverSource = "manual",
) {
  const session = await requireIncidentsEdit();
  const orgId = session.organization.id;
  // Источник приходит из браузера вместе с выбором: чужое значение не прошло бы
  // check-constraint, и человек увидел бы «Ошибка» вместо понятного отказа.
  if (employeeId && !DRIVER_SOURCES.includes(source)) throw new ActionError("invalid_field");
  if (employeeId) await assertOwnEmployee(orgId, employeeId);
  const supabase = await createClient();
  // Прежний водитель нужен ради его карточки: ДТП уезжает из ЕГО ленты истории,
  // и без пересбора она показывала бы чужое происшествие ещё долго.
  const { data: was } = await supabase
    .from("accidents")
    .select("driver_id")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  const { data, error } = await supabase
    .from("accidents")
    .update({ driver_id: employeeId, driver_source: employeeId ? source : null })
    .eq("id", id)
    .eq("organization_id", orgId)
    .is("voided_at", null)
    .select("id, vehicle_id");
  if (error) throwDbError(error.message);
  if (!data?.length) throw new ActionError("accident_not_found");
  await trackAction(session, "setAccidentDriver", "ok");
  revalidateAccident(id, data[0].vehicle_id as string, employeeId, (was?.driver_id as string | null) ?? null);
  revalidatePath("/employees");
}

/**
 * Вина. Уже выбранный полис и снятую франшизу смена вины НЕ переписывает:
 * протокол полиции приходит через две недели, и тихий пересчёт задним числом
 * поменял бы и полис, и франшизу под уже отправленным документом. Пересчитать
 * подсказку предлагает экран отдельной кнопкой (спек § 5.1).
 */
export async function setAccidentFault(id: string, fault: AccidentFault) {
  const session = await requireIncidentsEdit();
  if (!FAULTS.includes(fault)) throw new ActionError("invalid_field");
  const before = await saveBlock(session, id, { fault });
  await trackAction(session, "updateAccident", "ok");
  revalidateAccident(id, before.vehicle_id, before.driver_id);
}

/** Подсказка водителя — та же функция, что у штрафа: правило одно на продукт. */
export async function suggestAccidentDriver(
  vehicleId: string,
  occurredAt: string,
): Promise<DriverSuggestion> {
  const session = await requireIncidentsRead();
  const at = momentToUtcIso(occurredAt, session.organization.timezone);
  return suggestDriverAt(session, vehicleId, at);
}

/**
 * Подсказка полиса: покрытие по правилу 5.4 плюс СНИМОК франшизы. Снимок
 * возвращается вместе с полисом, а не дочитывается формой потом: между показом
 * и сохранением полис могут продлить с другой Selbstbeteiligung.
 */
export async function suggestAccidentInsurer(
  vehicleId: string,
  fault: AccidentFault,
): Promise<{
  policyId: string;
  insurer: string;
  policyNumber: string;
  deductible: number | null;
} | null> {
  const session = await requireIncidentsRead();
  if (!FAULTS.includes(fault)) throw new ActionError("invalid_field");
  const policies = await incidentsPolicies(session);
  const today = todayIn(session.organization.timezone);
  const found = suggestAccidentPolicy(policies, vehicleId, fault, today);
  return found
    ? {
        policyId: found.id,
        insurer: found.insurer,
        policyNumber: found.policy_number,
        deductible: found.deductible,
      }
    : null;
}

/**
 * Подпись на месте. Улика: только вставка, никаких update (164, по образцу 044).
 * Переподпись — НОВАЯ строка и новый файл; PDF берёт последнюю (latestSignatures).
 *
 * Путь несёт метку времени, поэтому upsert не нужен и коллизии не будет. В
 * бакете signatures удаления нет ни у кого (044/060) — и это правильно: улику
 * не стирают.
 */
export async function signAccident(
  accidentId: string,
  role: AccidentSignatureRole,
  dataUrl: string,
  signerName: string,
) {
  const session = await requireIncidentsEdit();
  const orgId = session.organization.id;
  if (role !== "driver" && role !== "other_party") throw new ActionError("invalid_field");
  const png = parseSignatureDataUrl(dataUrl);
  if (!png) throw new ActionError("invalid_signature_image");
  const supabase = await createClient();
  const own = await liveAccident(supabase, orgId, accidentId);
  // ДО бакета: подпись под неоформленными повреждениями — улика под пустым
  // бланком. Отказ здесь, а не после загрузки, иначе в бакете (где удаления нет
  // ни у кого) остался бы файл от несостоявшейся подписи.
  await assertDamageStepDone(supabase, orgId, accidentId);

  const path = `${orgId}/accidents/${accidentId}/${role}-${Date.now()}.png`;
  const { error: upErr } = await supabase.storage
    .from(STORAGE_BUCKETS.signatures)
    .upload(path, png, { contentType: "image/png", upsert: false });
  if (upErr) throw new Error(upErr.message);

  const { error } = await supabase.from("accident_signatures").insert({
    organization_id: orgId,
    accident_id: accidentId,
    role,
    // ПДн третьего лица: имя подписанта второй стороны. Режем, как и остальные.
    signer_name: String(signerName ?? "").trim().slice(0, MAX_TEXT),
    signature_path: path,
    created_by: session.userId,
  });
  if (error) {
    // Без строки файл в приватном бакете уже никто не найдёт — прибираем сразу.
    await createAdminClient().storage.from(STORAGE_BUCKETS.signatures).remove([path]);
    throwDbError(error.message);
  }
  await trackAction(session, "signAccident", "ok");
  revalidateAccident(accidentId, own.vehicle_id);
}

/**
 * Акт повреждений к этому ДТП.
 *
 * Акт заводят вечером обычным потоком, ДТП — утром; связь ставится в любом
 * порядке и не меняет сам акт ни на байт (спек § 5.1, находка A5). Проверяем
 * служебным клиентом: политики акта права `incidents` не знают, и обычным
 * клиентом «акта нет» отвечало бы на любой акт.
 */
export async function linkDamageAct(accidentId: string, inspectionId: string) {
  const session = await requireIncidentsEdit();
  const orgId = session.organization.id;
  const supabase = await createClient();
  const own = await liveAccident(supabase, orgId, accidentId);

  const { data: act } = await createAdminClient()
    .from("vehicle_damage_inspections")
    .select("id, vehicle_id, status")
    .eq("id", inspectionId)
    .eq("organization_id", orgId)
    .maybeSingle();
  // Чужая фирма, опечатка в ссылке или черновик чужого осмотра — выбирать нечего:
  // в списке карточки (incidentsDamageActs) таких строк нет по построению.
  if (!act || act.status !== "submitted") throw new ActionError("notFound");
  // А вот это человек делает руками: открыл акт соседней машины и прицепил его.
  if (act.vehicle_id !== own.vehicle_id) throw new ActionError("act_other_vehicle");

  const { data, error } = await supabase
    .from("accident_damage_inspections")
    .insert({
      organization_id: orgId,
      accident_id: accidentId,
      inspection_id: inspectionId,
      linked_by: session.userId,
    })
    .select("id");
  if (error) {
    // Повтор — не ошибка программы, а два нажатия подряд: говорим словами.
    if (error.code === "23505" || error.message.includes("duplicate key")) {
      throw new ActionError("already_linked");
    }
    throwDbError(error.message);
  }
  if (!data?.length) throw new ActionError("notSaved");
  // Отметку «своих повреждений нет» связь НЕ снимает: повреждение нашли через
  // два дня в мастерской, и обе записи верны — «на месте сочли, что цела» и
  // «акт есть». Тихо стереть утверждение человека мы не вправе; передумал —
  // снимает сам, через setNoOwnDamage(false).
  await trackAction(session, "linkDamageAct", "ok");
  revalidateAccident(accidentId, own.vehicle_id);
}

/** Отвязка. Сам акт при этом не меняется вовсе — связь это указатель, не улика. */
export async function unlinkDamageAct(accidentId: string, inspectionId: string) {
  const session = await requireIncidentsEdit();
  const orgId = session.organization.id;
  const supabase = await createClient();
  const own = await liveAccident(supabase, orgId, accidentId);

  const { data, error } = await supabase
    .from("accident_damage_inspections")
    .delete()
    .eq("organization_id", orgId)
    .eq("accident_id", accidentId)
    .eq("inspection_id", inspectionId)
    .select("id");
  if (error) throwDbError(error.message);
  // Ноль строк — это и «уже отвязано», и отказ политики: оба раза человеку
  // нужно обновить страницу, а не нажимать ещё раз.
  if (!data?.length) throw new ActionError("notFound");
  // Сняли последнюю связь и отметки «своих повреждений нет» нет — шаг снова
  // открыт, и подписи с бланком снова закрыты. Писать для этого нечего:
  // состояние шага считается запросом (damageStep) в момент проверки, нигде не
  // кэшируется и не хранится вторым полем, которое могло бы разойтись с фактом.
  await trackAction(session, "unlinkDamageAct", "ok");
  revalidateAccident(accidentId, own.vehicle_id);
}

/**
 * «Своих повреждений нет» — второй способ закрыть обязательный шаг
 * «Повреждения» (решение владельца 20.09): задели чужую машину, наша цела, и
 * акта не будет никогда. Без этого человек либо заводил бы пустой акт ради
 * галочки, либо не собрал бы бланк вовсе.
 *
 * Это УТВЕРЖДЕНИЕ человека, поэтому в строке остаются автор и время (пара
 * держится констрейнтом `accidents_no_own_damage_pair`). Снять отметку можно —
 * повреждение находят и через два дня, — и снятие тоже видно в журнале.
 */
export async function setNoOwnDamage(accidentId: string, none: boolean) {
  const session = await requireIncidentsEdit();
  const orgId = session.organization.id;
  const before = await saveBlock(session, accidentId, {
    no_own_damage_at: none ? new Date().toISOString() : null,
    no_own_damage_by: none ? session.userId : null,
  });
  // В журнал — только «да/нет»: ПДн второй стороны тут нет, а факт утверждения
  // и его отмены — ровно то, о чём спрашивают через полгода.
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "accident",
    entityId: accidentId,
    action: "accident_no_own_damage",
    payload: { none },
  });
  await trackAction(session, "setNoOwnDamage", "ok");
  revalidateAccident(accidentId, before.vehicle_id, before.driver_id);
}

/**
 * Страховая и деньги.
 *
 * Франшиза — СНИМОК на момент ДТП: пустое поле заполняется из выбранного полиса
 * здесь, на сервере, а не дочитывается формой. Полис потом продлевают с другой
 * Selbstbeteiligung, а платили мы по той, что действовала (спек § 5.1).
 */
export async function setAccidentInsurance(id: string, form: FormData) {
  const session = await requireIncidentsEdit();
  const policyId = String(form.get("policy_id") ?? "").trim() || null;

  let deductible = parseAmount(String(form.get("deductible") ?? ""));
  if (policyId) {
    // Полис свой? Список узкий и уже отфильтрован организацией и областью
    // (fleet/vehicle) — чужой id сюда не попадёт даже подделанной формой.
    const policy = (await incidentsPolicies(session)).find((p) => p.id === policyId);
    if (!policy) throw new ActionError("notFound");
    if (deductible === null) deductible = policy.deductible;
  }

  const before = await saveBlock(session, id, {
    policy_id: policyId,
    deductible,
    insurer_amount: parseAmount(String(form.get("insurer_amount") ?? "")),
    company_amount: parseAmount(String(form.get("company_amount") ?? "")),
  });
  await trackAction(session, "setAccidentInsurance", "ok");
  revalidateAccident(id, before.vehicle_id, before.driver_id);
}

/**
 * Дата исхода кнопкой; `null` — очистка.
 *
 * Проверки (находка B3): не в будущем и не раньше ДНЯ ДТП — второе ловит опечатку
 * года, из-за которой происшествие уезжает на десять лет назад и выпадает из всех
 * периодов. «Урегулировано» без сообщения страховой невозможно в обе стороны: и
 * поставить, и снять сообщение под урегулированным — то же держит констрейнт
 * `accidents_settled_needs_report`.
 *
 * Очистка пишет прежнее значение в журнал: «даты не было никогда» — худший вид
 * потери, её нечем опровергнуть. Дата — не ПДн третьего лица, её писать можно.
 */
export async function setAccidentDates(
  id: string,
  field: AccidentDateField,
  value: string | null,
) {
  const session = await requireIncidentsEdit();
  if (!DATE_FIELDS.includes(field)) throw new ActionError("invalid_field");
  const orgId = session.organization.id;
  const tz = session.organization.timezone;
  const supabase = await createClient();

  const { data: before } = await supabase
    .from("accidents")
    .select("id, vehicle_id, driver_id, occurred_at, voided_at, insurer_reported_on, settled_on")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!before) throw new ActionError("accident_not_found");
  if (before.voided_at) throw new ActionError("accident_voided");

  const date = value === null ? null : dateOrNull(value);
  if (date) {
    // «Сегодня» — в поясе фирмы: в 00:30 по Берлину UTC ещё вчера, и дата,
    // поставленная кнопкой, отказывалась бы как «в будущем».
    if (date > todayIn(tz)) throw new ActionError("date_in_future");
    if (date < dateIn(before.occurred_at as string, tz)) {
      throw new ActionError("date_before_offence");
    }
  }
  if (field === "settled_on" && date && !before.insurer_reported_on) {
    throw new ActionError("settle_needs_report");
  }
  if (field === "insurer_reported_on" && date === null && before.settled_on) {
    throw new ActionError("settle_needs_report");
  }
  // Порядок двух дат. «Урегулировано 3-го, сообщено 10-го» — не редкий случай, а
  // обычная опечатка в месяце, и молча принятая она ломает весь отсчёт: срок
  // сообщения страховой считается от сообщения, а закрытие — от урегулирования.
  // Проверяем ОБЕ стороны: и новую дату урегулирования против уже стоящего
  // сообщения, и сдвиг сообщения вперёд под уже закрытым делом.
  if (field === "settled_on" && date && before.insurer_reported_on) {
    if (date < (before.insurer_reported_on as string)) throw new ActionError("settle_before_report");
  }
  if (field === "insurer_reported_on" && date && before.settled_on) {
    if (date > (before.settled_on as string)) throw new ActionError("settle_before_report");
  }

  const { data, error } = await supabase
    .from("accidents")
    .update({ [field]: date })
    .eq("id", id)
    .eq("organization_id", orgId)
    .is("voided_at", null)
    .select("id");
  if (error) throwDbError(error.message);
  if (!data?.length) throw new ActionError("accident_not_found");

  if (date === null) {
    await recordAuditEvent({
      organizationId: orgId,
      actorId: session.userId,
      entityType: "accident",
      entityId: id,
      action: "accident_date_cleared",
      payload: { field, previous: (before as Record<string, unknown>)[field] ?? null },
    });
  }
  await trackAction(session, "setAccidentDates", "ok");
  revalidateAccident(id, before.vehicle_id as string, before.driver_id as string | null);
}

/**
 * Ошибочное ДТП помечается с причиной — и только так.
 *
 * Экшена `deleteAccident` в этом файле НЕТ вовсе: страж 164 удаление не
 * пропустит, а кнопка, которая всегда отказывает, — худший вид обещания.
 */
export async function voidAccident(id: string, reason: string) {
  const session = await requireIncidentsEdit();
  const orgId = session.organization.id;
  const text = String(reason ?? "").trim().slice(0, MAX_NOTE);
  // Пометка без причины — то же молчаливое стирание: через полгода никто не
  // вспомнит, почему происшествие исключено из счётчиков и из ленты сроков.
  if (!text) throw new ActionError("reason_required");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("accidents")
    .update({ voided_at: new Date().toISOString(), voided_by: session.userId, void_reason: text })
    .eq("id", id)
    .eq("organization_id", orgId)
    .is("voided_at", null)
    .select("id, vehicle_id, driver_id");
  if (error) throwDbError(error.message);
  if (!data?.length) throw new ActionError("accident_not_found");
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "accident",
    entityId: id,
    action: "accident_voided",
    payload: {}, // причина лежит в строке, журнал читают все
  });
  await trackAction(session, "voidAccident", "ok");
  revalidateAccident(id, data[0].vehicle_id as string, data[0].driver_id as string | null);
}

/**
 * Снять пометку «ошибочное» — обратный путь у необратимого на вид действия.
 *
 * Пометку ставят с обочины и по чужой подсказке («это не наша машина»), а через
 * час выясняется, что наша. До 20.09 выхода из этого состояния не было вовсе:
 * ДТП навсегда выпадало из счётчиков и ленты сроков, а завести его заново нельзя
 * — вместе с ним потерялись бы подписи, акты повреждений и собранный бланк.
 *
 * Стирания нет и здесь: в журнале остаются обе отметки — и пометка, и её снятие.
 * Причина (`void_reason`) уходит вместе с пометкой: держать её у живой записи
 * значит объяснять словами «ошибочное» то, что ошибочным больше не считается.
 */
export async function unvoidAccident(id: string) {
  const session = await requireIncidentsEdit();
  const orgId = session.organization.id;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("accidents")
    .update({ voided_at: null, voided_by: null, void_reason: null })
    .eq("id", id)
    .eq("organization_id", orgId)
    // Только помеченное: ноль строк на живом ДТП — это «нечего возвращать», и
    // человек должен прочитать причину, а не нажимать ещё раз.
    .not("voided_at", "is", null)
    .select("id, vehicle_id, driver_id");
  if (error) throwDbError(error.message);
  if (!data?.length) throw new ActionError("accident_not_voided");
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "accident",
    entityId: id,
    action: "accident_unvoided",
    payload: {}, // ни ПДн второй стороны, ни причины: журнал читает вся фирма
  });
  await trackAction(session, "unvoidAccident", "ok");
  revalidateAccident(id, data[0].vehicle_id as string, data[0].driver_id as string | null);
}

/**
 * Europäischer Unfallbericht в PDF.
 *
 * Порядок fail-closed: гард → ДТП живое → сборка (внутри — готовность подписей,
 * картинки, рендер, загрузка) → запись пути. Путь пишется ПОСЛЕДНИМ: файл без
 * строки — мусор, который уберут; строка без файла — ссылка в никуда, по
 * которой человек отдаст страховой 404.
 *
 * Без подписи водителя отказ, и словами: бланк без неё — не документ, а
 * черновик. Подписи второй стороны может не быть вовсе (решение владельца
 * 20.09) — её отсутствие печатается в самом бланке.
 *
 * Прежний файл НЕ удаляется (спек § 5.3): он мог уже уйти страховой.
 */
export async function buildUnfallbericht(accidentId: string) {
  const session = await requireIncidentsEdit();
  const orgId = session.organization.id;
  const supabase = await createClient();
  const own = await liveAccident(supabase, orgId, accidentId);
  // Шаг «Повреждения» — РАНЬШЕ подписи водителя (её отказ кидает сама сборка):
  // человек чинит недоделки в том порядке, в каком оформлял ДТП, а не прыгая с
  // конца бланка в начало.
  await assertDamageStepDone(supabase, orgId, accidentId);

  const built = await buildUnfallberichtFile(session, accidentId);

  const { data, error } = await supabase
    .from("accidents")
    .update({ report_path: built.path, report_built_at: built.builtAt })
    .eq("id", accidentId)
    .eq("organization_id", orgId)
    .is("voided_at", null)
    .select("id");
  if (error) throwDbError(error.message);
  // Ноль строк — ДТП успели пометить ошибочным из соседней вкладки. Файл уже
  // лежит в бакете и остаётся сиротой: удалить его пользовательским клиентом
  // нельзя (в documents удаляет только админ организации, 008/162), а тихо
  // записать путь в закрытую запись — хуже.
  if (!data?.length) throw new ActionError("accident_not_found");

  // В журнал — только факт: имя и страховая второй стороны в PDF есть (в этом
  // смысл бланка), а в audit_log их быть не должно (шапка файла).
  await trackAction(session, "buildUnfallbericht", "ok");
  revalidateAccident(accidentId, own.vehicle_id);
}
