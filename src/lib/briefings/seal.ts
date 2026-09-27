// src/lib/briefings/seal.ts — «отпечаток» закрытой ведомости (требование
// владельца 28.09, спек § 16 «Неизменность подписей»).
//
// Электронная подпись годится как доказательство, пока после подписи ни
// подписи, ни документ нельзя изменить незаметно. База держит это стражами
// (153/155/165/200), а отпечаток делает любую правку ВИДИМОЙ в самом документе:
// при закрытии сервер считает SHA-256 канонического содержания ведомости и
// пишет его в хэш-журнал (`staff_briefing_report_hashes`, `sealed`); Nachweis
// пересчитывает его по текущим данным, печатает и сверяет с записанным.
//
// Каноническое содержание — ровно то, что доказывает инструктаж: поля записи,
// строки ведомости и SHA-256 каждого файла подписи/листа. В него НЕ входят:
//   • статус и поля аннулирования — аннулирование законно меняет их после
//     закрытия и печатается в документе отдельной плашкой;
//   • материал (`material_*`) — его разрешено ДОГРУЗИТЬ после закрытия (153),
//     а подмену уже приложенного держат стражи 153/166 и политика бакета (200);
//   • служебные `updated_at` и т. п.;
//   • id учётных записей авторов (`created_by`, `closed_by`, у строк — `voided_by`).
//     `created_by` живёт на `on delete set null`: удаление аккаунта автора обнуляет
//     его каскадом (200, стыки 28.09, п. 4), и отпечаток с автором после этого
//     навсегда рисовал бы в Nachweis «изменено» при нетронутом содержании. Кто
//     закрыл и кто отменил подпись, держат стражи базы (153/155/200: ставит база,
//     правке не поддаётся); отпечаток — о том, ЧТО доказывает документ.
//     Формат поэтому v2; печатей v1 в облаке нет (200 туда ещё не применена).
//
// Чистая функция: порядок ключей и строк фиксирован, моменты времени
// приводятся к ISO в UTC — одна и та же ведомость всегда даёт одну строку.

export interface SealBriefing {
  id: string;
  organization_id: string;
  category: string;
  title: string;
  content_summary: string;
  briefing_date: string;
  duration_minutes: number | null;
  instructor_name: string;
  instructor_role: string;
  job_roles: string[];
  hire_employee_id: string | null;
  participant_mode: string;
  variant: string;
  delivery_mode: string | null;
  comprehension_checked: boolean;
  comprehension_note: string;
  questions_logged: boolean;
  closed_at: string | null;
  closed_by?: string | null;
  held_at?: string | null;
  instructor_signature_path?: string | null;
  instructor_signed_at?: string | null;
  created_by: string | null;
}

export interface SealParticipant {
  id: string;
  employee_id: string;
  job_role: string;
  cycle_months: number;
  status: string;
  signer_name: string | null;
  signature_path: string | null;
  signed_at: string | null;
  confirm_locale: string | null;
  absent_reason: string | null;
  void_reason: string | null;
  voided_at?: string | null;
  voided_by?: string | null;
}

/** Момент времени → ISO UTC с миллисекундами; null остаётся null. */
function moment(value: string | null | undefined): string | null {
  if (!value) return null;
  const t = Date.parse(value);
  return Number.isNaN(t) ? value : new Date(t).toISOString();
}

/**
 * Каноническая строка ведомости. `fileHashes` — SHA-256 содержимого каждого
 * файла подписи/листа по его пути (нет файла — `missing`: пропажа файла тоже
 * меняет отпечаток).
 */
export function sealPayload(
  briefing: SealBriefing,
  participants: SealParticipant[],
  fileHashes: Record<string, string>,
): string {
  const b = briefing;
  const file = (path: string | null | undefined) => (path ? (fileHashes[path] ?? "missing") : null);
  const head = [
    b.id,
    b.organization_id,
    b.category,
    b.title,
    b.content_summary,
    b.briefing_date,
    b.duration_minutes,
    b.instructor_name,
    b.instructor_role,
    [...b.job_roles].sort(),
    b.hire_employee_id,
    b.participant_mode,
    b.variant,
    b.delivery_mode,
    b.comprehension_checked,
    b.comprehension_note,
    b.questions_logged,
    moment(b.closed_at),
    moment(b.held_at),
    b.instructor_signature_path ?? null,
    file(b.instructor_signature_path),
    moment(b.instructor_signed_at),
  ];
  const rows = [...participants]
    .sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))
    .map((p) => [
      p.id,
      p.employee_id,
      p.job_role,
      p.cycle_months,
      p.status,
      p.signer_name,
      p.signature_path,
      file(p.signature_path),
      moment(p.signed_at),
      p.confirm_locale,
      p.absent_reason,
      p.void_reason,
      moment(p.voided_at),
    ]);
  return JSON.stringify({ v: 2, head, rows });
}

/** Все пути файлов, которые входят в отпечаток (без повторов). */
export function sealFilePaths(briefing: SealBriefing, participants: SealParticipant[]): string[] {
  const out = new Set<string>();
  if (briefing.instructor_signature_path) out.add(briefing.instructor_signature_path);
  for (const p of participants) if (p.signature_path) out.add(p.signature_path);
  return [...out].sort();
}
