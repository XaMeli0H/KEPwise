// src/lib/reports/personalfragebogen/fields.ts — что печатается на листе.
//
// Personalfragebogen для Lohnbüro — не копия бумажного бланка, а чистый лист
// данных (решение владельца 01.10): всё, что бухгалтеру нужно и что есть в
// приложении, без пустых граф бухгалтера, сеток галочек и подписей.
//
// Две чистые функции: `pfbFields` — данные сотрудника → готовые строки;
// `pfbSheet` — строки → разделы листа в порядке чтения. document.tsx только
// раскладывает лист. Тексты — немецкие КОНСТАНТЫ, не ключи словаря: лист читает
// немецкий Lohnbüro при любом языке интерфейса.
//
// Правила, которые нельзя «упростить»:
//  • Firma — только юридическое имя из Marktzugang; рабочее имя организации
//    («KEP Pilot», «Depot Köln») не печатаем никогда: неверный работодатель
//    хуже пустой строки. Депо/площадки на листе нет вовсе.
//  • Personalnummer и Personengruppe не печатаем (решение владельца 01.10):
//    их заводит сама Lohnbuchhaltung в DATEV, наши значения ей только мешают.
//  • Elterneigenschaft печатаем только «ja» (детей больше нуля). 0 в нашей
//    колонке — «детей нет на учёте», а для Pflegeversicherung важно «были ли
//    дети вообще»; ошибочное «nein» стоит человеку Kinderlosenzuschlag.
//  • Praktikum — только если он был ДО договора: галочка «со стажировки» с
//    11.09 ставит дату многим, кто стажёром не был, и тогда даты совпадают.
//    Конец практики — последний РАБОЧИЙ день перед договором (неделя фирмы и
//    праздники земли), а не календарный: договор с пн 28.09 → практика до пт
//    25.09 (решение владельца 01.10).
//  • Resturlaub — только известный и больше нуля: неизвестный не печатаем.
//    У ушедшего — год ухода и «Offen bei Austritt», а не текущий год (/qa 01.10).
//  • Schwerbehindert — строки нет вовсе, когда запрашивающему её не видно
//    (провайдер, ст. 9 DSGVO); «—» значило бы «не указано», а это неправда.
import { t } from "@/lib/i18n/messages";
import { formatIban, formatSvNumber, formatTaxId } from "@/lib/personnel/ids";
import { JOB_ROLE_KEY } from "@/lib/personnel/job-roles";
import { countryName } from "@/lib/personnel/licence";
import { lastWorkdayBefore } from "@/lib/scheduling/vacation";
import { pfbNameParts, type PfbEmployee, type PfbGap, type PfbGapField } from "@/lib/personnel/personalfragebogen-gaps";
import type { EmploymentType, VacationWeek } from "@/types/database";

export interface PfbFieldsInput {
  /** `employed_until` — дата ухода: у стажёра без договора это конец практики. */
  employee: PfbEmployee & { private_insured: boolean; employed_until: string | null };
  /** "hidden" — запрашивающему графа закрыта (провайдер): строки нет. */
  severeDisability: boolean | null | "hidden";
  /** Имя работодателя: legal_name из Marktzugang, иначе название головной компании (companyLegalName). */
  legalName: string;
  /**
   * Отпуск из гроссбуха; null — не посчитан. Год — текущий, у ушедшего — год
   * ухода (/qa 01.10: после ухода перенос не течёт дальше). `entitlementDays` —
   * снимок права этого года из строки года; нет — право с карточки. `exit` —
   * человек уже ушёл: остаток года ухода, открытый при уходе (Urlaubsabgeltung).
   */
  vacation: {
    year: number;
    carry: number;
    carryUnknown: boolean;
    entitlementDays?: number | null;
    exit?: { date: string; remaining: number } | null;
  } | null;
  /** Рабочая неделя фирмы и праздники земли локации — для конца практики. */
  calendar: { week: VacationWeek; holidays: ReadonlySet<string> | ReadonlyMap<string, unknown> };
}

/** Готовые строки листа; null — значения нет (печатается приглушённое «—»). */
export interface PfbFields {
  firma: string | null;
  name: string | null;
  nachname: string | null;
  vorname: string | null;
  /** Только если задан и отличается от фамилии; иначе строки нет. */
  geburtsname: string | null;
  geburtsdatum: string | null;
  geburtsort: string | null;
  geschlecht: "männlich" | "weiblich" | "divers" | null;
  staatsangehoerigkeit: string | null;
  /** false — строки Schwerbehindert нет вовсе (не видно запрашивающему). */
  zeigeSchwerbehindert: boolean;
  schwerbehindert: "ja" | "nein" | null;
  strasse: string | null;
  plzOrt: string | null;
  eintrittsdatum: string | null;
  taetigkeit: string | null;
  beschaeftigungsart: string | null;
  wochenstunden: string | null;
  probezeit: string | null;
  /** «08.06.–10.06.2026», у стажёра без договора «seit 08.06.2026», ушёл без договора — по дату ухода; null — строки нет. */
  praktikum: string | null;
  weitereBeschaeftigung: string | null;
  urlaubsanspruch: string | null;
  /** { label: «Resturlaub aus 2025», value: «4,5 Tage» }; null — строки нет. */
  resturlaub: { label: string; value: string } | null;
  /** { label: «Offen bei Austritt (31.10.2026)», value: «10 Tage» }; null — не ушёл или неизвестно. */
  austritt: { label: string; value: string } | null;
  steuerId: string | null;
  svNummer: string | null;
  krankenkasse: string | null;
  kinder: string | null;
  /** «ja» только при детях > 0; null — строки нет (никогда «nein»). */
  elterneigenschaft: "ja" | null;
  iban: string | null;
}

/** Вид занятости словами для Lohnbüro. «unknown» — пусто: это не вид, а пробел. */
export const EMPLOYMENT_TYPE_DE: Record<EmploymentType, string | null> = {
  full_time: "Vollzeit",
  part_time: "Teilzeit",
  mini_job: "Minijob",
  // Смысл Marktzugang (210, marktzugang/facts.ts): kurzfristige Beschäftigung.
  temporary: "Kurzfristige Beschäftigung",
  lent_out: "An Dritte verliehen",
  borrowed: "Leiharbeitnehmer (Verleiher rechnet ab)",
  managing_director: "Mitarbeitender Geschäftsführer",
  unknown: null,
};

const text = (s: string | null | undefined): string | null => {
  const v = (s ?? "").trim();
  return v ? v : null;
};

/** ISO-дата → «TT.MM.JJJJ» без часовых поясов: это календарная дата, не момент. */
export function deDate(iso: string | null | undefined): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  return m ? `${m[3]}.${m[2]}.${m[1]}` : null;
}

/** «08.06.–10.06.2026»; через границу года — обе даты полностью. */
function dateRange(from: string, to: string): string {
  const a = deDate(from)!;
  const b = deDate(to)!;
  return from.slice(0, 4) === to.slice(0, 4) ? `${a.slice(0, 6)}–${b}` : `${a}–${b}`;
}

const deNumber = (n: number) => n.toLocaleString("de-DE", { maximumFractionDigits: 2 });
const tage = (n: number) => `${deNumber(n)} ${n === 1 ? "Tag" : "Tage"}`;

const GENDER: Record<"m" | "w" | "d", PfbFields["geschlecht"]> = { m: "männlich", w: "weiblich", d: "divers" };

export function pfbFields(input: PfbFieldsInput): PfbFields {
  const e = input.employee;
  const name = pfbNameParts(e);
  const fullName = [name.first, name.last].filter(Boolean).join(" ");
  const birthName = text(e.birth_name);

  let praktikum: string | null = null;
  if (e.internship_started_on) {
    if (!e.employed_since) {
      // Стажёр без договора, но с датой ухода («Ende des Praktikums», 03.11):
      // практика закончилась в день ухода, а не «seit …» без конца.
      const until = e.employed_until?.slice(0, 10) ?? null;
      praktikum =
        until && until >= e.internship_started_on
          ? dateRange(e.internship_started_on, until)
          : `seit ${deDate(e.internship_started_on)}`;
    } else if (e.internship_started_on < e.employed_since) {
      const end = lastWorkdayBefore(e.employed_since.slice(0, 10), input.calendar.week, input.calendar.holidays);
      // Рабочих дней практики нет (кривые данные) — только начало, без выдуманного конца.
      praktikum =
        end && end >= e.internship_started_on
          ? dateRange(e.internship_started_on, end)
          : deDate(e.internship_started_on);
    }
  }

  const weitere =
    e.other_employment === true
      ? e.other_employment_marginal === true
        ? "ja · geringfügig"
        : e.other_employment_marginal === false
          ? "ja · nicht geringfügig"
          : "ja"
      : e.other_employment === false
        ? "nein"
        : null;

  const v = input.vacation;
  const kasse = text(e.health_insurance);
  // Право года из снимка строки года (у ушедшего — года ухода), иначе с карточки.
  const anspruch = v?.entitlementDays ?? e.vacation_days_per_year;

  return {
    firma: text(input.legalName),
    name: fullName || null,
    nachname: text(name.last),
    vorname: text(name.first),
    geburtsname:
      birthName && birthName.toLocaleLowerCase("de") !== name.last.toLocaleLowerCase("de") ? birthName : null,
    geburtsdatum: deDate(e.birth_date),
    geburtsort: text(e.birth_place),
    geschlecht: e.gender ? GENDER[e.gender] : null,
    // Название страны, а не прилагательное («Rumänien»): прилагательных под
    // каждую страну в Intl нет, а выдуманное было бы ошибкой в документе.
    staatsangehoerigkeit: e.nationality ? countryName(e.nationality, "de") : null,
    zeigeSchwerbehindert: input.severeDisability !== "hidden",
    schwerbehindert:
      input.severeDisability === true ? "ja" : input.severeDisability === false ? "nein" : null,
    strasse: text(e.address_street),
    plzOrt: [text(e.address_postal_code), text(e.address_city)].filter(Boolean).join(" ") || null,
    eintrittsdatum: deDate(e.employed_since),
    taetigkeit: e.job_role ? t("de", JOB_ROLE_KEY[e.job_role]) : null,
    beschaeftigungsart: EMPLOYMENT_TYPE_DE[e.employment_type] ?? null,
    wochenstunden: e.weekly_hours != null ? `${deNumber(e.weekly_hours)} Std.` : null,
    probezeit:
      e.probation === true
        ? e.probation_months
          ? `ja · ${e.probation_months} ${e.probation_months === 1 ? "Monat" : "Monate"}`
          : "ja"
        : e.probation === false
          ? "nein"
          : null,
    praktikum,
    weitereBeschaeftigung: weitere,
    urlaubsanspruch: anspruch != null ? `${tage(anspruch)}/Jahr` : null,
    resturlaub:
      v && !v.carryUnknown && v.carry > 0 ? { label: `Resturlaub aus ${v.year - 1}`, value: tage(v.carry) } : null,
    // Неизвестный перенос года ухода — и остаток при уходе неизвестен: не печатаем.
    austritt:
      v?.exit && !v.carryUnknown
        ? { label: `Offen bei Austritt (${deDate(v.exit.date)})`, value: tage(v.exit.remaining) }
        : null,
    steuerId: text(e.tax_id) ? formatTaxId(e.tax_id) : null,
    svNummer: text(e.social_security_number) ? formatSvNumber(e.social_security_number) : null,
    krankenkasse: e.private_insured ? (kasse ? `${kasse} (privat versichert)` : "privat versichert") : kasse,
    kinder: e.children_count != null ? String(e.children_count) : null,
    elterneigenschaft: e.children_count != null && e.children_count > 0 ? "ja" : null,
    iban: text(e.iban) ? formatIban(e.iban) : null,
  };
}

// ── Лист ──────────────────────────────────────────────────────────────────────

/** Строка листа: подпись над значением; `tabular` — цифры одной ширины (номера). */
export type PfbRow = { label: string; value: string | null; tabular?: boolean };
/**
 * `half` — раздел занимает половину ширины и встаёт рядом со следующим таким
 * же: короткие «Urlaub» и «Bankverbindung» строкой из двух колонок держат
 * лист на одной странице без мелкого шрифта.
 */
export type PfbSection = { title: string; rows: PfbRow[]; half?: boolean };
export interface PfbSheet {
  company: string | null;
  name: string;
  /** «Fahrer · Vollzeit seit 01.03.2024». */
  subline: string | null;
  /** «Fehlende Angaben: …» — подписи граф, которых не хватает бухгалтеру. */
  missing: string[];
  /** Leiharbeitnehmer: зарплату считает Verleiher — вместо списка пробелов. */
  agency: boolean;
  sections: PfbSection[];
}

/** Подписи пробелов на листе — те же слова, что у строк. */
const GAP_LABEL: Record<PfbGapField, string | null> = {
  name: "Name",
  address_street: "Straße und Hausnummer",
  address_postal_code: "PLZ",
  address_city: "Ort",
  birth_date: "Geburtsdatum",
  social_security_number: "Sozialversicherungsnummer",
  tax_id: "Steuer-ID",
  health_insurance: "Krankenkasse",
  iban: "IBAN",
  employed_since: "Eintrittsdatum",
  employment_type: "Beschäftigungsart",
  weekly_hours: "Wöchentliche Arbeitszeit",
  vacation_days_per_year: "Urlaubsanspruch",
  nationality: "Staatsangehörigkeit",
  severe_disability: "Schwerbehindert",
  other_employment: "Weitere Beschäftigung",
  birth_place: "Geburtsort/-land",
  gender: "Geschlecht",
  // Работодателя без юр. имени в листе нет — это пробел, как и в карточке:
  // счёт пунктов на листе и в блоке карточки совпадает.
  company_legal_name: "Firma",
};

/** Подстрока под именем: должность, вид занятости с даты. */
function subline(f: PfbFields): string | null {
  const work = [f.beschaeftigungsart, f.eintrittsdatum ? `seit ${f.eintrittsdatum}` : null].filter(Boolean).join(" ");
  const parts = [f.taetigkeit, work || null];
  return parts.filter(Boolean).join(" · ") || null;
}

export function pfbSheet(f: PfbFields, gaps: PfbGap[] | "agency"): PfbSheet {
  const persoenlich: PfbRow[] = [
    { label: "Nachname", value: f.nachname },
    { label: "Vorname", value: f.vorname },
    ...(f.geburtsname ? [{ label: "Geburtsname", value: f.geburtsname }] : []),
    { label: "Geburtsdatum", value: f.geburtsdatum, tabular: true },
    { label: "Geburtsort/-land", value: f.geburtsort },
    { label: "Geschlecht", value: f.geschlecht },
    { label: "Staatsangehörigkeit", value: f.staatsangehoerigkeit },
    ...(f.zeigeSchwerbehindert ? [{ label: "Schwerbehindert", value: f.schwerbehindert }] : []),
  ];
  const beschaeftigung: PfbRow[] = [
    { label: "Eintrittsdatum", value: f.eintrittsdatum, tabular: true },
    { label: "Tätigkeit", value: f.taetigkeit },
    { label: "Beschäftigungsart", value: f.beschaeftigungsart },
    { label: "Wöchentliche Arbeitszeit", value: f.wochenstunden },
    { label: "Probezeit", value: f.probezeit },
    ...(f.praktikum ? [{ label: "Praktikum", value: f.praktikum, tabular: true }] : []),
    { label: "Weitere Beschäftigung", value: f.weitereBeschaeftigung },
  ];
  const urlaub: PfbRow[] = [
    { label: "Urlaubsanspruch", value: f.urlaubsanspruch },
    ...(f.resturlaub ? [{ label: f.resturlaub.label, value: f.resturlaub.value }] : []),
    ...(f.austritt ? [{ label: f.austritt.label, value: f.austritt.value }] : []),
  ];
  const steuer: PfbRow[] = [
    { label: "Steuer-ID", value: f.steuerId, tabular: true },
    { label: "Sozialversicherungsnummer", value: f.svNummer, tabular: true },
    { label: "Krankenkasse", value: f.krankenkasse },
    // Elterneigenschaft — в той же строке, что число детей, и только «ja».
    { label: "Kinder", value: f.kinder && f.elterneigenschaft ? `${f.kinder} · Elterneigenschaft (PV): ja` : f.kinder },
  ];
  return {
    company: f.firma,
    name: f.name ?? "—",
    subline: subline(f),
    missing:
      gaps === "agency" ? [] : gaps.map((g) => GAP_LABEL[g.field]).filter((x): x is string => Boolean(x)),
    agency: gaps === "agency",
    sections: [
      { title: "Persönliche Angaben", rows: persoenlich },
      {
        title: "Anschrift",
        rows: [
          { label: "Straße und Hausnummer", value: f.strasse },
          { label: "PLZ Ort", value: f.plzOrt },
        ],
      },
      { title: "Beschäftigung", rows: beschaeftigung },
      { title: "Steuer und Sozialversicherung", rows: steuer },
      { title: "Urlaub", rows: urlaub, half: true },
      { title: "Bankverbindung", rows: [{ label: "IBAN", value: f.iban, tabular: true }], half: true },
    ],
  };
}
