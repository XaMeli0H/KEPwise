// src/lib/marktzugang/trackers.ts — три трекера Marktzugang (BNetzA / PQ-KEP /
// договор заказчика) из справочника, реестра и данных фирмы. No I/O.
//
// ТЗ v2 § 2: три списка — три трекера, общего процента нет. Статус пункта НЕ
// хранится: сроки истекают сами, ночью, без записи в базу (спек Р4, П12), —
// поэтому это чистая функция, её зовут страница, колокольчик и ассистент.
//
// Цвета строго по ТЗ § 2 (спек Р5):
//   зелёный — документ есть и действует;
//   жёлтый  — истекает в `warn_days` пункта;
//   красный — только подтверждённое: срок прошёл;
//   серый   — нет документа, он не подтверждён или не хватает данных фирмы.
// Пустое поле никогда не красное.
//
// Распознанное не считается, пока не подтверждено (Р6): в сроки идёт только
// документ со статусом `ok`. Неподтверждённый — серый «уточните».
import type {
  MaDocType,
  MaDocumentStatus,
  MaItemCondition,
  MaList,
  MaListItem,
  MaRegistrationStatus,
} from "@/types/database";
import { addDaysIso, addMonthsClamped, daysBetween } from "./dates";

// ── Вход ─────────────────────────────────────────────────────────────────────

/** Документ реестра — то, что нужно для сроков (без файла и заметки). */
export type EngineDoc = {
  id: string;
  doc_type: string;
  instance_key: string | null;
  status: MaDocumentStatus;
  issued_on: string | null;
  valid_until: string | null;
  created_at: string;
  restricted: boolean;
};

export type EngineMark = {
  id: string;
  list_code: string;
  doc_type: string;
  instance_key: string | null;
  reason: string;
};

/** Факты о фирме, от которых зависят условия пунктов. `null` — не хватает данных. */
export type EngineFacts = {
  hasEmployees: boolean | null;
  heavyVehicles: boolean | null;
  /** Вариант заявки BNetzA — действующий (выбранный или по умолчанию «документы»). */
  route: "license" | "documents";
  legalPerson: boolean | null;
  /** Заявка в BNetzA подана (подал / принята / внесён). */
  bnetzaFiled: boolean;
  /** Кассы, где застрахованы сотрудники (коды справочника), + MINIJOB при Minijobber'ах. */
  insurers: string[];
  directors: { key: string; name: string }[];
  gemeinden: string[];
  /** Заказчики фирмы в верхнем регистре («DPD», «Hermes») — любой включает договорный список. */
  clients: string[];
};

export type EngineCatalog = {
  docTypes: ReadonlyMap<string, MaDocType>;
  lists: readonly MaList[];
  items: readonly MaListItem[];
};

// ── Выход ────────────────────────────────────────────────────────────────────

/**
 * `historic` — экземпляр, которого в данных фирмы больше нет (касса без людей,
 * слитая касса, бывший GF), а его документ уже истёк: продлевать нечего,
 * строка остаётся в истории, в счёт и колокольчик не идёт (QA 29.09).
 */
export type RowState =
  | "ok"
  | "expiring"
  | "expired"
  | "missing"
  | "unconfirmed"
  | "undetermined"
  | "marked"
  | "historic"
  /** Документ действует, но в нём подтверждённый негатив (долги, записи в Schuldnerverzeichnis) — этап 4. */
  | "problem";
export type RowColor = "green" | "yellow" | "red" | "gray" | "none";

/** Чего не хватает, чтобы понять, нужен ли пункт. */
export type UndeterminedReason =
  | "has_employees"
  | "heavy_vehicles"
  | "legal_form"
  | "insurers"
  | "directors"
  | "gemeinden";

export type TrackerRow = {
  /** Экземпляр: код кассы, id GF, община; null — у типов без экземпляров. */
  instanceKey: string | null;
  state: RowState;
  /** Документ, который засчитан (или неподтверждённый — при `unconfirmed`). */
  doc: EngineDoc | null;
  /** Какой тип документа закрыл пункт (у альтернатив — один из группы). */
  docType: string;
  expiresOn: string | null;
  daysLeft: number | null;
  /** PQ-KEP: документ действует, но к отправке старше «N месяцев на момент проверки». */
  refreshForCheck: boolean;
  /** Отметка «не относится» — если `state === "marked"`. */
  mark: EngineMark | null;
  undeterminedReason: UndeterminedReason | null;
  /** Правило, из-за которого строка «проблема» (R-D1, R-D7). */
  blockedBy?: string | null;
  /** У пункта лимит возраста, а у документа нет даты выдачи (T2). */
  issueDateMissing?: boolean;
};

/**
 * Документы с блокирующей находкой (этап 4): id → правило и списки, где он не
 * засчитывается (пустой массив — во всех).
 */
export type BlockedDocs = ReadonlyMap<string, { rule: string; lists: readonly string[] }>;

export type TrackerItem = {
  /** Ключ пункта: id строки списка или `<список>:<группа>` у альтернатив. */
  key: string;
  listCode: string;
  /** Типы документа пункта; у альтернатив — несколько («GüKG ИЛИ EU-Lizenz»). */
  docTypes: string[];
  instanceKind: MaDocType["instance_kind"];
  mandatory: boolean;
  warnDays: number;
  rows: TrackerRow[];
};

/**
 * `gray` = `missing + unconfirmed + undetermined`: «не загружено», «проверить»
 * и «не хватает данных» — разные задачи, и на карточке они разные строки.
 */
export type TrackerCounts = {
  green: number;
  yellow: number;
  red: number;
  gray: number;
  missing: number;
  unconfirmed: number;
  undetermined: number;
  marked: number;
  /** Красные из-за негатива в документе (этап 4) — отдельно от просроченных. */
  problem: number;
};

export type Tracker = {
  list: MaList;
  items: TrackerItem[];
  counts: TrackerCounts;
  /** PQ-KEP: сколько документов к отправке нужно обновить (не старше N мес на момент проверки). */
  refreshForCheck: number;
};

// ── Правила ──────────────────────────────────────────────────────────────────

const LEGAL_PERSONS = new Set(["gmbh", "ug", "ag", "gmbh_co_kg"]);

/** Юрлицо по коду правовой формы; `null` — форма не указана. */
export function isLegalPerson(legalFormCode: string | null): boolean | null {
  // «Другая» (SE, eG, KGaA, Ltd …) — юрлицо это или нет, не известно: пункты
  // «только для юрлиц» — «не хватает данных», а не «не относится» (QA 29.09, J4).
  if (!legalFormCode || legalFormCode === "other") return null;
  return LEGAL_PERSONS.has(legalFormCode);
}

export function isFiled(status: MaRegistrationStatus): boolean {
  return status === "submitted" || status === "provisional" || status === "registered";
}

/**
 * Заказчик отмечен в профиле: пресет («DPD», «Hermes») или прежний свободный текст
 * «GLS Germany» (до v2 форма просила писать через запятую полным названием) — по
 * целому слову. Нужен галочкам профиля; применимость списка — `listApplies`.
 */
export function hasClient(clients: readonly string[], code: string): boolean {
  const c = code.toUpperCase();
  const word = new RegExp(`(^|[^A-Z0-9])${c.replace(/[^A-Z0-9]/g, "")}([^A-Z0-9]|$)`);
  return clients.some((x) => x.toUpperCase() === c || word.test(x.toUpperCase()));
}

/**
 * Список показывается фирме: закон и сертификация — всем; договорный
 * («Unterlagen Auftraggeber») — фирме, у которой в профиле указан хоть один
 * заказчик, какой угодно (решение владельца 18.10: не один конкретный). `client_code`
 * списка — признак «договорный», а не имя заказчика.
 */
export function listApplies(list: MaList, facts: Pick<EngineFacts, "clients">, today: string): boolean {
  if (list.valid_from > today) return false;
  if (list.valid_to && list.valid_to < today) return false;
  if (!list.client_code) return true;
  return facts.clients.some((c) => c.trim() !== "");
}

function itemActive(item: MaListItem, today: string): boolean {
  return item.active_from <= today && (!item.active_to || item.active_to >= today);
}

/** true / false / null (не хватает данных, чтобы решить). */
function conditionHolds(condition: MaItemCondition | null, facts: EngineFacts): boolean | null {
  switch (condition) {
    case null:
      return true;
    case "has_employees":
      return facts.hasEmployees;
    case "no_employees":
      return facts.hasEmployees === null ? null : !facts.hasEmployees;
    case "has_heavy_vehicles":
      return facts.heavyVehicles;
    case "route_documents":
      return facts.route === "documents";
    case "route_license":
      return facts.route === "license";
    case "legal_person":
      return facts.legalPerson;
    case "bnetza_filed":
      return facts.bnetzaFiled;
  }
}

const REASON_OF_CONDITION: Partial<Record<MaItemCondition, UndeterminedReason>> = {
  has_employees: "has_employees",
  no_employees: "has_employees",
  has_heavy_vehicles: "heavy_vehicles",
  legal_person: "legal_form",
};

/**
 * Последний день действия документа для пункта списка. Срок — в пункте, не
 * только в типе (208): справка Finanzamt для PQ-KEP «ежегодно», для Auftraggeber — полгода.
 * Явная дата «gültig bis» и возраст по пункту — действует то, что раньше.
 */
export function expiryFor(doc: Pick<EngineDoc, "issued_on" | "valid_until">, type: MaDocType, item: MaListItem): string | null {
  const itemAge = item.max_age_months != null || item.max_age_days != null;
  let months: number | null = null;
  let days: number | null = null;
  if (itemAge) {
    months = item.max_age_months;
    days = item.max_age_days;
  } else if (type.validity_source === "issue_date" || (type.validity_source === "explicit_until" && !doc.valid_until)) {
    months = type.default_max_age_months;
    days = type.default_max_age_days;
  }
  let byAge: string | null = null;
  if (doc.issued_on) {
    if (months != null) byAge = addMonthsClamped(doc.issued_on, months);
    else if (days != null) byAge = addDaysIso(doc.issued_on, days);
  }
  const explicit = doc.valid_until;
  if (byAge && explicit) return byAge < explicit ? byAge : explicit;
  return byAge ?? explicit;
}

/**
 * Какая из двух версий новее: даты выдачи сравниваются между собой, «до» — между
 * собой; смешивать нельзя. Раньше бралось `issued_on ?? valid_until`, и старая
 * лицензия без даты выдачи («до» 31.12.2026) побеждала продление, выданное
 * 20.11.2026 — ложный «истёк» с письмом владельцу (QA 29.09, T1). Нечем
 * сравнить — последний загруженный.
 */
export function compareVersions(
  a: Pick<EngineDoc, "issued_on" | "valid_until" | "created_at">,
  b: Pick<EngineDoc, "issued_on" | "valid_until" | "created_at">,
): number {
  if (a.issued_on && b.issued_on && a.issued_on !== b.issued_on) return a.issued_on > b.issued_on ? 1 : -1;
  if (a.valid_until && b.valid_until && a.valid_until !== b.valid_until) return a.valid_until > b.valid_until ? 1 : -1;
  if (a.created_at !== b.created_at) return a.created_at > b.created_at ? 1 : -1;
  return 0;
}

/** Свежайший документ по `compareVersions`. */
function newest(docs: EngineDoc[]): EngineDoc | null {
  let best: EngineDoc | null = null;
  for (const d of docs) if (!best || compareVersions(d, best) > 0) best = d;
  return best;
}

/**
 * У типа со сроком по «gültig bis» дата выдачи нужна, если хоть один пункт
 * ограничивает возраст (Auftraggeber: квал. UBB BG не старше 6 мес.) — без неё лимит
 * молча не действует (QA 29.09, T2).
 */
export function issueDateRequired(type: Pick<MaDocType, "code" | "validity_source">, items: readonly MaListItem[]): boolean {
  if (type.validity_source !== "explicit_until") return true;
  return items.some(
    (i) => i.doc_type === type.code && (i.max_age_months != null || i.max_age_days != null || i.max_age_at_check_months != null),
  );
}

const STATE_RANK: Record<RowState, number> = {
  ok: 0,
  expiring: 1,
  marked: 2,
  historic: 2,
  expired: 3,
  problem: 3,
  unconfirmed: 4,
  missing: 5,
  undetermined: 6,
};

export function rowColor(state: RowState): RowColor {
  switch (state) {
    case "ok":
      return "green";
    case "expiring":
      return "yellow";
    case "expired":
    case "problem":
      return "red";
    case "marked":
    case "historic":
      return "none";
    default:
      return "gray";
  }
}

function evaluateRow(args: {
  item: MaListItem;
  type: MaDocType;
  instanceKey: string | null;
  docs: EngineDoc[];
  today: string;
  blocked?: BlockedDocs;
}): TrackerRow {
  const { item, type, instanceKey, today } = args;
  const mine = args.docs.filter(
    (d) => d.doc_type === type.code && (type.instance_kind === "none" || d.instance_key === instanceKey),
  );
  const base = {
    instanceKey,
    docType: type.code,
    refreshForCheck: false,
    mark: null,
    undeterminedReason: null,
  };
  const current = newest(mine.filter((d) => d.status === "ok"));
  if (!current) {
    const pending = newest(mine.filter((d) => d.status === "needs_confirmation"));
    return {
      ...base,
      state: pending ? "unconfirmed" : "missing",
      doc: pending,
      expiresOn: null,
      daysLeft: null,
    };
  }
  const expiresOn = expiryFor(current, type, item);
  const daysLeft = expiresOn ? daysBetween(today, expiresOn) : null;
  let state: RowState =
    daysLeft === null ? "ok" : daysLeft < 0 ? "expired" : daysLeft <= item.warn_days ? "expiring" : "ok";
  // Просроченный остаётся просроченным; действующий с негативом — «проблема».
  // Лимит возраста у пункта есть, а даты выдачи нет — возраст неизвестен:
  // не зелёный, а «уточни дату выдачи» (QA 29.09, T2).
  const ageLimited = item.max_age_months != null || item.max_age_days != null || item.max_age_at_check_months != null;
  const issueDateMissing = ageLimited && !current.issued_on;
  if (issueDateMissing && state === "ok") state = "expiring";
  const block = args.blocked?.get(current.id);
  const blockedHere = block && (block.lists.length === 0 || block.lists.includes(item.list_code));
  if (blockedHere && state !== "expired") state = "problem";
  const refreshForCheck =
    state !== "expired" &&
    item.max_age_at_check_months != null &&
    current.issued_on != null &&
    addMonthsClamped(current.issued_on, item.max_age_at_check_months) < today;
  return {
    ...base,
    state,
    doc: current,
    expiresOn,
    daysLeft,
    refreshForCheck,
    blockedBy: blockedHere ? block.rule : null,
    ...(issueDateMissing ? { issueDateMissing: true } : {}),
  };
}

function expectedKeys(type: MaDocType, facts: EngineFacts): string[] {
  if (type.instance_kind === "insurer") return facts.insurers;
  if (type.instance_kind === "director") return facts.directors.map((d) => d.key);
  if (type.instance_kind === "gemeinde") return facts.gemeinden;
  return [];
}

function instanceKeysFor(type: MaDocType, facts: EngineFacts, docs: EngineDoc[]): string[] {
  const fromDocs = docs
    .filter((d) => d.doc_type === type.code && d.instance_key && (d.status === "ok" || d.status === "needs_confirmation"))
    .map((d) => d.instance_key as string);
  return [...new Set([...expectedKeys(type, facts), ...fromDocs])];
}

const EMPTY_INSTANCE_REASON: Record<Exclude<MaDocType["instance_kind"], "none">, UndeterminedReason> = {
  insurer: "insurers",
  director: "directors",
  gemeinde: "gemeinden",
};

function findMark(marks: EngineMark[], list: string, docTypes: string[], instanceKey: string | null): EngineMark | null {
  return (
    marks.find(
      (m) =>
        m.list_code === list &&
        docTypes.includes(m.doc_type) &&
        (m.instance_key === null || m.instance_key === instanceKey),
    ) ?? null
  );
}

function markedRow(docType: string, mark: EngineMark, instanceKey: string | null = null): TrackerRow {
  return { ...undeterminedRow(docType, "has_employees", instanceKey), state: "marked", undeterminedReason: null, mark };
}

function undeterminedRow(docType: string, reason: UndeterminedReason, instanceKey: string | null = null): TrackerRow {
  return {
    instanceKey,
    state: "undetermined",
    doc: null,
    docType,
    expiresOn: null,
    daysLeft: null,
    refreshForCheck: false,
    mark: null,
    undeterminedReason: reason,
  };
}

// ── Трекеры ──────────────────────────────────────────────────────────────────

export function buildTrackers(input: {
  catalog: EngineCatalog;
  docs: EngineDoc[];
  marks: EngineMark[];
  facts: EngineFacts;
  today: string;
  blocked?: BlockedDocs;
}): Tracker[] {
  const { catalog, docs, marks, facts, today, blocked } = input;
  const lists = [...catalog.lists]
    .filter((l) => listApplies(l, facts, today))
    .sort((a, b) => a.sort_order - b.sort_order);

  return lists.map((list) => {
    const listItems = catalog.items
      .filter((i) => i.list_code === list.code && itemActive(i, today) && catalog.docTypes.has(i.doc_type))
      .sort((a, b) => a.sort_order - b.sort_order);

    // Альтернативы (group_code) — один пункт на группу, в порядке первого участника.
    const groups: MaListItem[][] = [];
    const byGroup = new Map<string, MaListItem[]>();
    for (const item of listItems) {
      if (!item.group_code) {
        groups.push([item]);
        continue;
      }
      const existing = byGroup.get(item.group_code);
      if (existing) existing.push(item);
      else {
        const g = [item];
        byGroup.set(item.group_code, g);
        groups.push(g);
      }
    }

    const items: TrackerItem[] = [];
    for (const group of groups) {
      const head = group[0];
      // При варианте A (лицензия GüKG/EU) документы Abs. 2 и 3 не нужны
      // (§ 6 Abs. 4 S. 1 PostG): в законном списке остаются лицензия и подтверждение.
      if (
        list.is_statutory &&
        facts.route === "license" &&
        head.condition !== "route_license" &&
        head.condition !== "bnetza_filed"
      ) {
        continue;
      }
      const holds = conditionHolds(head.condition, facts);
      if (holds === false) continue;

      const types = group.map((i) => catalog.docTypes.get(i.doc_type) as MaDocType);
      const docTypes = types.map((t) => t.code);
      const instanceKind = types[0].instance_kind;
      let rows: TrackerRow[];

      if (holds === null) {
        rows = [undeterminedRow(head.doc_type, REASON_OF_CONDITION[head.condition as MaItemCondition] ?? "has_employees")];
      } else if (instanceKind === "none") {
        const mark = findMark(marks, list.code, docTypes, null);
        if (mark) {
          rows = [markedRow(head.doc_type, mark)];
        } else {
          // Лучший из альтернатив: действующая лицензия любой из двух закрывает пункт.
          const candidates = group.map((item, idx) =>
            evaluateRow({ item, type: types[idx], instanceKey: null, docs, today, blocked }),
          );
          rows = [candidates.reduce((a, b) => (STATE_RANK[b.state] < STATE_RANK[a.state] ? b : a))];
        }
      } else {
        const keys = instanceKeysFor(types[0], facts, docs);
        if (keys.length === 0) {
          const mark = findMark(marks, list.code, docTypes, null);
          rows = mark
            ? [markedRow(head.doc_type, mark)]
            : [undeterminedRow(head.doc_type, EMPTY_INSTANCE_REASON[instanceKind])];
        } else {
          // Экземпляр, известный только по старому документу, когда данные
          // фирмы экземпляры знают (касса без людей, слитая касса, бывший GF):
          // пока документ действует — показываем, истёк — в историю, не красным.
          const expected = new Set(expectedKeys(types[0], facts));
          rows = keys.map((key) => {
            const mark = findMark(marks, list.code, docTypes, key);
            if (mark) {
              return markedRow(head.doc_type, mark, key);
            }
            const row = evaluateRow({ item: head, type: types[0], instanceKey: key, docs, today, blocked });
            if (expected.size > 0 && !expected.has(key) && (row.state === "expired" || row.state === "unconfirmed")) {
              return { ...row, state: "historic" as const, refreshForCheck: false };
            }
            return row;
          });
        }
      }

      items.push({
        key: head.group_code ? `${list.code}:${head.group_code}` : head.id,
        listCode: list.code,
        docTypes,
        instanceKind,
        mandatory: head.mandatory,
        warnDays: head.warn_days,
        rows,
      });
    }

    const counts: TrackerCounts = {
      green: 0,
      yellow: 0,
      red: 0,
      gray: 0,
      missing: 0,
      unconfirmed: 0,
      undetermined: 0,
      marked: 0,
      problem: 0,
    };
    let refreshForCheck = 0;
    for (const item of items) {
      for (const row of item.rows) {
        if (row.refreshForCheck) refreshForCheck++;
        // Необязательный пункт (подтверждение до подачи) не делает трекер серым.
        if (!item.mandatory && row.state === "missing") continue;
        if (row.state === "historic") continue;
        const color = rowColor(row.state);
        if (color === "none") counts.marked++;
        else counts[color]++;
        if (row.state === "missing" || row.state === "unconfirmed" || row.state === "undetermined" || row.state === "problem") {
          counts[row.state]++;
        }
      }
    }
    return { list, items, counts, refreshForCheck };
  });
}

// ── Регистрация BNetzA ───────────────────────────────────────────────────────

/** Конец перехода для старых регистраций § 36 (Vfg. 42/2026). */
export const BNETZA_TRANSITION_END = "2026-08-19";
/** Общий срок временного разрешения (R-F7) — запасной, если правило не прочитано. */
export const BNETZA_PROVISIONAL_UNTIL = "2027-03-31";

export type RegistrationView = {
  status: MaRegistrationStatus;
  color: RowColor;
  /** Ключ словаря с пояснением статуса. */
  hintKey: string;
  /** Штраф «до 500 000 €» — только если человек сам отметил «не подавал» (R-F3). */
  showFine: boolean;
  /** До какого дня действует временное разрешение (provisional). */
  until: string | null;
  daysLeft: number | null;
  /** Подал больше 4 недель назад и всё ещё без ответа (R-F2). */
  checkStatus: boolean;
};

export function registrationView(
  profile: {
    bnetza_status: MaRegistrationStatus;
    bnetza_applied_on: string | null;
    bnetza_provisional_until: string | null;
  } | null,
  today: string,
  provisionalUntil: string = BNETZA_PROVISIONAL_UNTIL,
): RegistrationView {
  const status = profile?.bnetza_status ?? "unknown";
  const base = { status, showFine: false, until: null, daysLeft: null, checkStatus: false };
  switch (status) {
    case "unknown":
      return { ...base, color: "gray", hintKey: "maRegHintUnknown" };
    case "not_submitted":
      return { ...base, color: "red", hintKey: "maRegHintNotSubmitted", showFine: true };
    case "rejected":
      return { ...base, color: "red", hintKey: "maRegHintRejected" };
    case "submitted": {
      const applied = profile?.bnetza_applied_on ?? null;
      const checkStatus = applied !== null && daysBetween(applied, today) > 28;
      return {
        ...base,
        color: "yellow",
        hintKey: today > BNETZA_TRANSITION_END ? "maRegHintSubmittedAfterTransition" : "maRegHintSubmitted",
        checkStatus,
      };
    }
    case "provisional": {
      // Индивидуальная дата от BNetzA, если введена; иначе общий срок правила.
      const until = profile?.bnetza_provisional_until ?? provisionalUntil;
      const daysLeft = daysBetween(today, until);
      if (daysLeft < 0) return { ...base, color: "red", hintKey: "maRegHintProvisionalEnded", until, daysLeft };
      return { ...base, color: daysLeft <= 60 ? "yellow" : "green", hintKey: "maRegHintProvisional", until, daysLeft };
    }
    case "registered":
      return { ...base, color: "green", hintKey: "maRegHintRegistered" };
  }
}

// ── Сводки для обзора ────────────────────────────────────────────────────────

export type ExpiringEntry = {
  doc: EngineDoc;
  docType: string;
  instanceKey: string | null;
  expiresOn: string;
  daysLeft: number;
  lists: string[];
  /** Хоть в одном списке уже в пороге своего пункта (`warn_days`) — жёлтый, как в трекере. */
  warn: boolean;
};

/** «Истекает в ближайшие N дней»: каждый документ один раз, с самым ранним сроком по спискам. */
export function expiringWithin(trackers: Tracker[], days: number): ExpiringEntry[] {
  const byDoc = new Map<string, ExpiringEntry>();
  for (const tr of trackers) {
    for (const item of tr.items) {
      for (const row of item.rows) {
        if (!row.doc || row.expiresOn === null || row.daysLeft === null) continue;
        if (row.state !== "ok" && row.state !== "expiring") continue;
        if (row.daysLeft > days) continue;
        const prev = byDoc.get(row.doc.id);
        if (!prev) {
          byDoc.set(row.doc.id, {
            doc: row.doc,
            docType: row.docType,
            instanceKey: row.instanceKey,
            expiresOn: row.expiresOn,
            daysLeft: row.daysLeft,
            lists: [tr.list.code],
            warn: row.state === "expiring",
          });
        } else {
          if (!prev.lists.includes(tr.list.code)) prev.lists.push(tr.list.code);
          prev.warn ||= row.state === "expiring";
          if (row.expiresOn < prev.expiresOn) {
            prev.expiresOn = row.expiresOn;
            prev.daysLeft = row.daysLeft;
          }
        }
      }
    }
  }
  return [...byDoc.values()].sort((a, b) => a.expiresOn.localeCompare(b.expiresOn));
}

/** У документа — срок по каждому списку, где он засчитан (прогулка B2). */
export type DocUsage = { listCode: string; state: RowState; expiresOn: string | null };

export function usageByDoc(trackers: Tracker[]): Map<string, DocUsage[]> {
  const out = new Map<string, DocUsage[]>();
  for (const tr of trackers) {
    for (const item of tr.items) {
      for (const row of item.rows) {
        if (!row.doc || row.state === "unconfirmed") continue;
        const list = out.get(row.doc.id) ?? [];
        if (!list.some((u) => u.listCode === tr.list.code)) {
          list.push({ listCode: tr.list.code, state: row.state, expiresOn: row.expiresOn });
        }
        out.set(row.doc.id, list);
      }
    }
  }
  return out;
}

export type NextStep = {
  /** Ключ словаря фразы; `{name}` — название документа, `{list}` — список, `{count}`, `{date}`. */
  key: string;
  params: { name?: string; list?: string; count?: number; date?: string };
  href: string;
  color: RowColor;
};

/**
 * «Следующий шаг» — одна конкретная фраза (ТЗ § 7). Порядок: регистрация
 * BNetzA (закон) → просроченное по спискам → неподтверждённое → недостающее →
 * ближайший срок. `nameOf` отдаёт название типа документа.
 */
export function nextStep(args: {
  registration: RegistrationView;
  trackers: Tracker[];
  unconfirmedCount: number;
  nameOf: (docType: string) => string;
}): NextStep {
  const { registration, trackers, nameOf } = args;
  const bnetza = trackers.find((t) => t.list.is_statutory);
  if (registration.status === "unknown") {
    return { key: "maNextRegUnknown", params: {}, href: "/marktzugang/lists/BNETZA", color: "gray" };
  }
  if (registration.status === "not_submitted" || registration.status === "rejected") {
    const missing = bnetza ? firstRow(bnetza, (s) => s === "missing" || s === "expired") : null;
    if (missing) {
      return {
        key: "maNextRegPrepare",
        params: { name: nameOf(missing.row.docType) },
        href: "/marktzugang/lists/BNETZA",
        color: "red",
      };
    }
    return { key: "maNextRegFile", params: {}, href: "/marktzugang/lists/BNETZA", color: "red" };
  }
  if (registration.color === "red") {
    return { key: "maNextRegProvisionalEnded", params: {}, href: "/marktzugang/lists/BNETZA", color: "red" };
  }
  for (const tr of trackers) {
    const expired = firstRow(tr, (s) => s === "expired");
    if (expired) {
      return {
        key: "maNextRenew",
        params: { name: nameOf(expired.row.docType), list: listShortName(tr.list.code) },
        href: `/marktzugang/lists/${tr.list.code}`,
        color: "red",
      };
    }
  }
  if (args.unconfirmedCount > 0) {
    return {
      key: "maNextConfirm",
      params: { count: args.unconfirmedCount },
      href: "/marktzugang/documents?f=confirm",
      color: "gray",
    };
  }
  for (const tr of trackers) {
    const missing = firstRow(tr, (s) => s === "missing", true);
    if (missing) {
      return {
        key: "maNextUpload",
        params: { name: nameOf(missing.row.docType), list: listShortName(tr.list.code) },
        href: `/marktzugang/lists/${tr.list.code}`,
        color: "gray",
      };
    }
  }
  for (const tr of trackers) {
    const undetermined = firstRow(tr, (s) => s === "undetermined");
    if (undetermined) {
      return {
        key: "maNextData",
        params: { list: listShortName(tr.list.code) },
        href: `/marktzugang/lists/${tr.list.code}`,
        color: "gray",
      };
    }
  }
  const soon = expiringWithin(trackers, 60)[0];
  if (soon) {
    return {
      key: "maNextExpiring",
      params: { name: nameOf(soon.docType), date: soon.expiresOn },
      href: "/marktzugang/documents?f=expiring",
      color: soon.warn ? "yellow" : "green",
    };
  }
  return { key: "maNextAllGood", params: {}, href: "/marktzugang/documents", color: "green" };
}

function firstRow(
  tracker: Tracker,
  match: (s: RowState) => boolean,
  mandatoryOnly = false,
): { item: TrackerItem; row: TrackerRow } | null {
  for (const item of tracker.items) {
    if (mandatoryOnly && !item.mandatory) continue;
    for (const row of item.rows) if (match(row.state)) return { item, row };
  }
  return null;
}

/** Короткое имя списка для фраз и бейджей: имена собственные, не переводятся. */
export function listShortName(code: string): string {
  if (code === "BNETZA") return "BNetzA";
  if (code === "PQKEP") return "PQ-KEP";
  if (code === "AUFTRAGGEBER") return "Auftraggeber";
  return code;
}

/** Коды списков через запятую → «BNetzA, Auftraggeber» (письма о просроченных бумагах). */
export function listShortNames(csv: string): string {
  return csv.split(",").filter(Boolean).map(listShortName).join(", ");
}
