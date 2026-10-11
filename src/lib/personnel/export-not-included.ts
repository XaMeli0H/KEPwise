// src/lib/personnel/export-not-included.ts — чего нет в выгрузке данных человека (ст. 15).
//
// Действие кладёт в файл `notIncluded` — ключи JSON, которых в нём нет, — и
// `notIncludedReason`: почему. В файл никто не заглядывает сразу: экран обязан
// сказать то же словами, иначе неполная выгрузка уходит человеку как полная.
// Причин две, и текст у них разный (/qa 11.10):
//   • `right` — у выгружающего нет права на раздел. Раздел назван вместе с правом,
//     которое его открывает: «дни курьера (право «Отпуска»)» — иначе непонятно,
//     кого просить;
//   • `provider` — аккаунт платформы: эти данные закрыты ему при любых правах.
//     «Нет права» было бы неправдой — выгрузку делает сотрудник компании.
// Здесь — соответствие «ключ файла → подпись раздела и модуль» и сборка строки; чистая логика.

/** Почему разделов нет в файле. */
export type NotIncludedReason = "provider" | "right";

/** Ключ файла → ключ подписи раздела и модуль, право на который раздел открывает. */
const PART: Record<string, { label: string; module: string }> = {
  worktimeDays: { label: "worktime", module: "worktime" },
  payTerms: { label: "worktime", module: "worktime" },
  worktimeMonths: { label: "worktime", module: "worktime" },
  worktimeSettings: { label: "worktime", module: "worktime" },
  worktimeJournal: { label: "worktime", module: "worktime" },
  courierDays: { label: "empExportPartCourierDays", module: "scheduling" },
  severe_disability: { label: "severeDisability", module: "hr" },
};

/**
 * Разделы, которых нет в файле: в порядке файла, без повторов (пять ключей рабочего
 * времени — один раздел). `module` — ключ подписи модуля, чьё право раздел открывает;
 * у незнакомого ключа его нет, а подпись — сам ключ: `t()` вернёт его же, и человек
 * увидит хотя бы имя, а не тишину.
 */
export function notIncludedParts(notIncluded: unknown): { label: string; module: string | null }[] {
  if (!Array.isArray(notIncluded)) return [];
  const out: { label: string; module: string | null }[] = [];
  for (const key of notIncluded) {
    if (typeof key !== "string" || !key) continue;
    const part = PART[key] ?? { label: key, module: null };
    if (!out.some((p) => p.label === part.label)) out.push(part);
  }
  return out;
}

/** Ключи подписей разделов, которых нет в файле (см. `notIncludedParts`). */
export function notIncludedLabelKeys(notIncluded: unknown): string[] {
  return notIncludedParts(notIncluded).map((p) => p.label);
}

/** Причина из ответа действия или из файла; незнакомое значение — «нет права», как было до причин. */
export function notIncludedReasonOf(value: unknown): NotIncludedReason {
  return value === "provider" ? "provider" : "right";
}

/**
 * Строка под кнопкой выгрузки; null — в файл вошло всё. Переводчики приходят
 * аргументами (клиентский хук даёт свои `t` / `tf`).
 */
export function notIncludedLine(
  notIncluded: unknown,
  reason: NotIncludedReason,
  t: (key: string) => string,
  tf: (key: string, params: Record<string, string | number>) => string,
): string | null {
  const parts = notIncludedParts(notIncluded);
  if (!parts.length) return null;
  if (reason === "provider") {
    // Право тут ни при чём — разделы названы без него.
    return tf("empExportNotIncludedProvider", { list: parts.map((p) => t(p.label)).join(", ") });
  }
  const list = parts
    .map((p) => (p.module ? tf("empExportPartWithRight", { part: t(p.label), module: t(p.module) }) : t(p.label)))
    .join(", ");
  return tf("empExportNotIncluded", { list });
}
