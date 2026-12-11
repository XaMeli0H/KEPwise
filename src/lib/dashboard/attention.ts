// «Требует внимания» на ПК-дашбордах: чистая сборка групп. У каждой группы свой
// источник и своё право; нет права — группы нет совсем, а не «0» (спек
// 2026-10-05, «общий механизм»). Ни базы, ни сессии: права приходят готовыми.
import { formatNumber, intlLocale } from "@/lib/i18n/datetime";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { reminderDetail, reminderTitle } from "@/lib/reminders/detail";
import type { Reminder } from "@/lib/reminders/query";

export type AttentionGroupId =
  | "empDocs"
  | "onboarding"
  | "sickNote"
  | "briefing"
  | "vacationCarry"
  | "service"
  | "vehicleDocs"
  | "missingReg"
  | "inspection"
  | "extinguisher"
  | "missingItems"
  | "damage"
  | "policies"
  | "tasks";

export type AttentionGroup = {
  id: AttentionGroupId;
  severity: "red" | "yellow";
  /** Сколько людей / машин (разных объектов), а не строк ленты. */
  count: number;
  /** Подпись группы на языке зрителя. */
  label: string;
  items: { label: string; href: string; note?: string }[];
  /** Куда вести заголовок группы — туда, где это чинят. */
  href?: string;
  /** Сводная группа (одно условие на всех): готовый текст вместо списка имён. */
  summary?: string;
  /** Группа телефона (документы, онбординг): карточка показывает её всегда, первой, и не прячет под «Ещё N». */
  pinned?: boolean;
};

export type AttentionRights = {
  health: boolean;
  compliance: boolean;
  vacationCarry: boolean;
  fleet: boolean;
  inspection: boolean;
  insurance: boolean;
};

type Spec = {
  id: AttentionGroupId;
  section: "employees" | "fleet";
  right: (r: AttentionRights) => boolean;
  match: (r: Reminder) => boolean;
  labelKey: string;
  href?: string;
  /** item — по объекту (ссылка без query/hash); topics — одна строка «тем: N»; summary — одна сводная. */
  mode: "item" | "topics" | "summary";
  /**
   * Подпись в строке «Не показано по правам: …» — у групп со своим правом сверх
   * права на раздел. Без неё группа скрываться не может (право раздела уже есть).
   */
  hiddenKey?: string;
};

const SPECS: Spec[] = [
  { id: "sickNote", section: "employees", right: (r) => r.health, match: (r) => r.category === "sick_note", labelKey: "dashAttnSickNote", mode: "item", hiddenKey: "dashHiddenSick" },
  { id: "briefing", section: "employees", right: (r) => r.compliance, match: (r) => r.category === "briefing", labelKey: "dashAttnBriefing", mode: "topics", hiddenKey: "dashHiddenBriefings" },
  { id: "vacationCarry", section: "employees", right: (r) => r.vacationCarry, match: (r) => r.category === "vacation", labelKey: "dashAttnVacationCarry", mode: "summary", hiddenKey: "dashHiddenVacationCarry" },
  {
    id: "vehicleDocs",
    section: "fleet",
    right: (r) => r.fleet,
    match: (r) => r.category === "document" && r.key.startsWith("vdoc-") && r.key !== "vdoc-missing-reg",
    labelKey: "dashAttnVehicleDocs",
    mode: "item",
  },
  { id: "missingReg", section: "fleet", right: (r) => r.fleet, match: (r) => r.key === "vdoc-missing-reg", labelKey: "dashAttnMissingReg", mode: "summary" },
  { id: "inspection", section: "fleet", right: (r) => r.fleet, match: (r) => r.category === "inspection" && r.key.startsWith("inspection-"), labelKey: "dashAttnInspection", href: "/inspection", mode: "item" },
  // Огнетушитель — своя группа: срок с наклейки, а не обход (спек).
  { id: "extinguisher", section: "fleet", right: (r) => r.fleet, match: (r) => r.category === "inspection" && r.key.startsWith("fx-"), labelKey: "dashAttnExtinguisher", href: "/inspection", mode: "item" },
  // Нет в машине (11.12): огнетушитель, сетка, папка водителя не отмечены в последнем обходе.
  { id: "missingItems", section: "fleet", right: (r) => r.fleet, match: (r) => r.category === "inspection" && r.key.startsWith("miss:"), labelKey: "dashAttnMissing", href: "/inspection", mode: "item" },
  { id: "damage", section: "fleet", right: (r) => r.fleet && r.inspection, match: (r) => r.category === "damage", labelKey: "dashAttnDamage", mode: "item", hiddenKey: "dashHiddenDamage" },
  { id: "policies", section: "fleet", right: (r) => r.fleet && r.insurance, match: (r) => r.category === "insurance", labelKey: "dashAttnPolicies", href: "/insurance", mode: "item", hiddenKey: "dashHiddenPolicies" },
  { id: "tasks", section: "fleet", right: (r) => r.fleet, match: (r) => r.category === "task", labelKey: "dashAttnTasks", mode: "item" },
];

/**
 * Короткие виды документов машины — те же, что на шкале «Сроки на 90 дней»;
 * длинные названия ленты («Техосмотр (HU/TÜV)», «Wartungspaket — договор на ТО
 * у дилера») растягивали карточку на шесть строк (ревью 05.10).
 */
const VDOC_SHORT_KEY: Record<string, string> = {
  vdocTuvHu: "dashDlHu",
  vdocRegistration: "dashDlRegistration",
  vdocInsurance: "vdocInsurance",
  vdocLeasing: "vdocLeasing",
  vdocWarranty: "warranty",
  vdocMaintenancePackage: "dashDlPackage",
  vdocAccounting: "vdocAccounting",
  otherDoc: "otherDoc",
};

/** «15.09» — день и месяц по правилам языка зрителя; UTC — дата без пояса. */
function dayMonth(iso: string, locale: Locale): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Intl.DateTimeFormat(intlLocale(locale), { day: "2-digit", month: "2-digit", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d)));
}

/** Строка документа машины: «HU/TÜV 15.09». */
function vehicleDocNote(r: Reminder, locale: Locale): string {
  const kind = r.detailKey ? t(locale, VDOC_SHORT_KEY[r.detailKey] ?? r.detailKey) : "";
  return [kind, r.detailDate ? dayMonth(r.detailDate, locale) : ""].filter(Boolean).join(" ");
}

/** «огнетушитель, папка водителя» — без «Нет в машине:», оно уже в подписи группы. */
function missingItemsNote(r: Reminder, locale: Locale): string {
  const items = r.detailParams?.items;
  const keys = items && typeof items === "object" && "keys" in items ? items.keys : [];
  // Первая вещь начинает фразу после «·» — с заглавной, остальные посреди фразы —
  // со строчной (как missingItemsText); в немецком существительные всегда с заглавной.
  return keys
    .map((k, i) => {
      const s = t(locale, k);
      return i === 0 || locale === "de" ? s : s.charAt(0).toLocaleLowerCase(locale) + s.slice(1);
    })
    .join(", ");
}

/** Ссылка без query и якоря: два больничных одного человека — один объект. */
function baseHref(href: string): string {
  return href.split(/[?#]/)[0];
}

/** Группы, где заголовок строки ленты — машина («госномер · марка модель»). */
const VEHICLE_TITLE_GROUPS = new Set<AttentionGroupId>(["inspection", "extinguisher", "missingItems", "damage", "policies"]);

const sevOf = (list: Reminder[]): "red" | "yellow" => (list.some((r) => r.severity === "red") ? "red" : "yellow");
const redFirst = (a: Reminder, b: Reminder) => Number(b.severity === "red") - Number(a.severity === "red");

/** Красные группы первыми; внутри — порядок исходного списка. */
/**
 * Что карточка «Внимание» не показывает из-за прав зрителя — подписи групп для
 * строки «Не показано по правам: …». Иначе «Всё в порядке» у кадровика без права
 * на инструктажи читалось бы как «инструктажи в порядке» (QA 05.10). Провайдер
 * больничных не видит никогда — у него в списке «сканы больничных» (скрыта именно
 * группа сканов; сами больничные у него закрыты отдельно — sickProviderBlocked).
 */
export function hiddenByRights(rights: AttentionRights, section: "employees" | "fleet", locale: Locale): string[] {
  return SPECS.filter((s) => s.section === section && s.hiddenKey && !s.right(rights)).map((s) => t(locale, s.hiddenKey!));
}

export function sortGroups(groups: AttentionGroup[]): AttentionGroup[] {
  return [...groups].sort((a, b) => Number(b.severity === "red") - Number(a.severity === "red"));
}

function buildGroup(spec: Spec, list: Reminder[], locale: Locale): AttentionGroup {
  const label = t(locale, spec.labelKey);
  const severity = sevOf(list);
  const first = list[0];

  if (spec.mode === "summary") {
    // Сводная строка движка уже говорит число: «у N машин», «сотрудников: N».
    // Строк бывает несколько — «Все локации» (07.10): у каждого депо своя сводная
    // строка с тем же ключом, и число группы — их СУММА, а не число первой.
    // В одной локации строка одна, и сумма равна ей самой.
    const rawOf = (r: Reminder) => (spec.id === "missingReg" ? Number.parseInt(r.detail, 10) : Number(r.titleParams?.count));
    const raws = list.map(rawOf).filter((n) => Number.isFinite(n) && n > 0);
    const raw = raws.reduce((a, b) => a + b, 0);
    const count = raw > 0 ? raw : 1;
    const summary =
      spec.id === "missingReg"
        ? raw > 0
          ? tFormat(locale, "dashAttnMissingRegSummary", { count })
          : label
        : reminderTitle(raws.length > 1 ? { ...first, titleParams: { ...first.titleParams, count } } : first, locale) || label;
    // Несколько строк с разными ссылками (у одного депо — карточка единственного
    // человека, у другого — список) — ведём в раздел, а не в чью-то карточку.
    const sameHref = list.every((r) => r.href === first.href);
    // «Нет Zulassung» — без ссылки в заголовке: /fleet не отбирает эти машины, и
    // число в карточке не нашлось бы по ссылке (ревью стыков 05.10).
    const href = spec.id === "missingReg" ? undefined : (spec.href ?? (sameHref ? first.href : `/${spec.section}`));
    return { id: spec.id, severity, count, label, items: [], href, summary };
  }

  if (spec.mode === "topics") {
    // Инструктаж: строки движка — «N сотрудников (тема)» по корзинам срока, и
    // полные тексты тем растягивали карточку на восемь строк (ревью 05.10).
    // Одна сводная строка: сколько тем требуют действия; подробности — по ссылке,
    // туда же, куда ведёт колокольчик. Ключ строки: briefing-<тема>-<корзина>.
    const topics = new Set(list.map((r) => r.key.match(/^briefing-(.+)-(?:overdue|never|due-soon)$/)?.[1] ?? r.key));
    const count = topics.size;
    const summary = tFormat(locale, "dashAttnBriefingSummary", { count });
    return { id: spec.id, severity, count, label, items: [], href: spec.href ?? first.href, summary };
  }

  // По объекту: строки одного человека/машины склеиваем, подписи через «;».
  // Документы машины — коротко: госномер и «HU/TÜV 15.09; Гарантия 26.10».
  const docs = spec.id === "vehicleDocs";
  // Больничный без скана: заголовок ленты «Нет больничного листа — Имя, с 29.09.2026»
  // повторял название группы — на дашборде имя и «с 29.09» (прогон 05.10).
  const sick = spec.id === "sickNote";
  const missing = spec.id === "missingItems";
  // Строки о машине — «B-KEP 1002 · Ford Transit»; на дашборде хватает номера (как у
  // документов): с маркой строка полисов занимала восемь строк карточки (прогон 05.10).
  // Задачи — нет: без машины их заголовок — свободный текст.
  const plateOnly = docs || VEHICLE_TITLE_GROUPS.has(spec.id);
  const byObject = new Map<string, { label: string; href: string; notes: string[] }>();
  for (const r of [...list].sort(redFirst)) {
    const key = baseHref(r.href);
    const note = docs
      ? vehicleDocNote(r, locale)
      : missing
        ? missingItemsNote(r, locale)
      : sick
        ? r.titleDate
          ? tFormat(locale, "dashAttnSickSince", { date: dayMonth(r.titleDate, locale) })
          : ""
        : reminderDetail(r, locale);
    const cur = byObject.get(key);
    if (cur) {
      if (note && !cur.notes.includes(note)) cur.notes.push(note);
    } else {
      const title = reminderTitle(r, locale);
      const name = sick ? r.titleParams?.name : undefined;
      const label = plateOnly ? title.split(" · ")[0] : name ? String(name) : title;
      byObject.set(key, { label, href: r.href, notes: note ? [note] : [] });
    }
  }
  const items = [...byObject.values()].map((o) => ({
    label: o.label,
    href: o.href,
    ...(o.notes.length ? { note: o.notes.join("; ") } : {}),
  }));
  return { id: spec.id, severity, count: byObject.size, label, items, href: spec.href };
}

/**
 * Горизонт карточки «Требует внимания» у автопарка (решение владельца 11.10): срок дальше
 * месяца сюда ещё не выходит. Движок напоминаний предупреждает о документах и полисах за
 * 60 дней, и карточка неделями держала HU/TÜV, до которого ещё полтора месяца, — рядом с
 * тем, что горит сегодня. Дальние сроки никуда не теряются: они на шкале «Сроки на 90
 * дней» и в «Уведомлениях». Просроченное и строки без даты горизонт не трогает.
 */
export const ATTENTION_HORIZON_DAYS = 30;

/** Дата ISO плюс N дней; UTC — это дата без пояса. */
function plusDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * Группы из ленты движка для одного раздела. Ленту зовёт вызывающий БЕЗ
 * маршрутизации и скрытия крестиком: дашборд показывает состояние раздела, а не
 * личные задачи зрителя. `today` — сегодня по поясу фирмы: с ним у автопарка
 * действует горизонт в месяц; без него (тесты, старые вызовы) — вся лента.
 */
export function groupReminders(
  reminders: Reminder[],
  rights: AttentionRights,
  section: "employees" | "fleet",
  locale: Locale,
  today?: string,
): AttentionGroup[] {
  const horizon = today && section === "fleet" ? plusDays(today, ATTENTION_HORIZON_DAYS) : null;
  // Виды, которых нет на шкале «Сроки на 90 дней», горизонт не трогает: иначе срок через
  // 31–60 дней не был бы виден на дашборде нигде (ревью стыков 11.10).
  const offScale = (r: Reminder) => r.detailKey === "vdocAccounting" || r.detailKey === "otherDoc";
  const near = (r: Reminder) => !horizon || !r.detailDate || r.detailDate <= horizon || offScale(r);
  const out: AttentionGroup[] = [];
  for (const spec of SPECS) {
    if (spec.section !== section || !spec.right(rights)) continue;
    const list = reminders.filter(spec.match).filter(near);
    if (list.length > 0) out.push(buildGroup(spec, list, locale));
  }
  return sortGroups(out);
}

type RosterPerson = { id: string; full_name: string };

/**
 * Документы и онбординг — из списка сотрудников (те же числа, что на телефоне),
 * подписи — те же ключи `docExpiring` / `onboardingIncomplete`. Строка списка не
 * различает «истёк» и «скоро», поэтому обе группы жёлтые.
 */
export function rosterGroups(roster: { docList: RosterPerson[]; obList: RosterPerson[] }, locale: Locale): AttentionGroup[] {
  const make = (id: AttentionGroupId, labelKey: string, list: RosterPerson[]): AttentionGroup[] =>
    list.length === 0
      ? []
      : [
          {
            id,
            severity: "yellow",
            pinned: true,
            count: list.length,
            label: t(locale, labelKey),
            items: list.map((p) => ({ label: p.full_name, href: `/employees/${p.id}` })),
          },
        ];
  return [...make("empDocs", "docExpiring", roster.docList), ...make("onboarding", "onboardingIncomplete", roster.obList)];
}

/** Порог ТО по пробегу — тот же, что у стадии «сервис» (SERVICE_SOON движка). */
export const SERVICE_KM_THRESHOLD = 2000;
/** Красный порог — как `calc_health_status` в базе (≤ 500 км) и стадия «просрочено» у карточки. */
export const SERVICE_KM_RED = 500;

/**
 * ТО по пробегу из строк автопарка (`vehicle_health.km_until_service`), а не из
 * категории `service` движка: километры — факт, «заказано ли уже» здесь не
 * учитываем. Красный — остаток ≤ 500 км (как стадия у карточки), иначе жёлтый;
 * текст «просрочено на N км» — только при отрицательном остатке.
 */
export function serviceGroup(
  rows: { id: string; plate: string; kmLeft: number }[],
  locale: Locale,
): AttentionGroup | null {
  const due = rows.filter((r) => r.kmLeft <= SERVICE_KM_THRESHOLD).sort((a, b) => a.kmLeft - b.kmLeft);
  if (due.length === 0) return null;
  return {
    id: "service",
    severity: due.some((r) => r.kmLeft <= SERVICE_KM_RED) ? "red" : "yellow",
    count: due.length,
    label: t(locale, "dashAttnService"),
    items: due.map((r) => ({
      label: r.plate,
      href: `/fleet/${r.id}`,
      note: tFormat(locale, r.kmLeft < 0 ? "dashAttnKmOver" : "dashAttnKmLeft", {
        km: formatNumber(Math.abs(r.kmLeft), locale, 0),
      }),
    })),
    // Плитки «Сервис» в автопарке с 20.10 нет — ведём на список парка: у зрителя
    // права на «Обслуживание» может не быть.
    href: "/fleet",
  };
}
