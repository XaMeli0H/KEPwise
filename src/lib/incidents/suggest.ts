// src/lib/incidents/suggest.ts — кто был за рулём в момент (спек § 3.2).
//
// Одно правило на продукт: штраф сегодня, ДТП завтра. Чистое, без I/O — входы
// собирает lookup-server.ts, а сама развилка живёт здесь и покрыта тестами.
//
// Почему развилка, а не «взять водителя»: подсказка ставит на письмо из органа ИМЯ
// ЖИВОГО ЧЕЛОВЕКА, и дальше по этому имени идут передача в орган, удержание из
// зарплаты и разговор. Названный неверно человек платит за чужое, а пометка «по
// плану» звучит увереннее выбора руками, поэтому спорный случай отдаём человеку
// списком, а не решаем за него.
//
// ПЛАН ПЕРЕБИВАЕТ ЗАКРЕПЛЕНИЕ НЕ ВСЕГДА (находка B1). Доска сама решает, на какой
// машине ехала замена: сначала её собственный бус, и только если своего нет — бус
// того, кого заменяют (board.ts:294-295). Значит «на туре был Ион» не означает «Ион
// ехал на этой машине». Поэтому `planCandidates` сюда приходят УЖЕ отфильтрованными
// по номеру нашей машины: если у замены свой бус, её клетка несёт её номер, и в
// список она не попадает. Вытесненный Stammfahrer в этот день не ездил вовсе — об
// этом говорим отдельной строкой, а не молча называем его.
//
// `current` — ОТДЕЛЬНЫЙ ИСХОД (находка B2). После импорта история закреплений
// начинается днём импорта: для штрафа за прошлый месяц отрезков нет, и подстановка
// нынешнего водителя была бы подменой прошлого настоящим. Экран говорит прямо, а
// подтверждение сохраняет source = "current" — в статистике такие строки отличимы.
import type { FineDriverSource } from "@/types/database";

export interface DriverCandidate {
  employeeId: string;
  reason: "plan" | "assignment" | "current";
  /** Номер тура — только у кандидата плана. */
  tourNumber: string | null;
}

export interface DriverSuggestion {
  employeeId: string | null;
  /** `manual` здесь не рождается никогда: это исход правки человеком. */
  source: Exclude<FineDriverSource, "manual"> | null;
  candidates: DriverCandidate[];
  /** С какого дня вообще ведётся журнал закреплений фирмы; null — не ведётся. */
  historySince: string | null;
  /** На чём построен вывод — ключ i18n и его параметры, а не готовая строка. */
  explainKey: string | null;
  explainParams: Record<string, string | number>;
  /** Оговорка рядом с выводом (вытесненный Stammfahrer). */
  warningKey: string | null;
}

export interface SuggestInput {
  /** Люди, ехавшие в этот день на турах, чью клетку доска отдала НАШЕЙ машине. */
  planCandidates: { employeeId: string; tourNumber: string }[];
  /** Кого называет журнал закреплений на этот момент; null — не называет. */
  assignmentDriver: string | null;
  /** Есть ли у машины хоть один отрезок в журнале. */
  hasHistory: boolean;
  /** Нынешний закреплённый водитель машины. */
  currentDriver: string | null;
  historySince: string | null;
  /** День нарушения в поясе фирмы (YYYY-MM-DD). */
  day: string;
  /** Закреплённого вытеснила замена со своей машиной — он в этот день не ездил. */
  stammDisplaced: boolean;
}

const empty = (historySince: string | null): DriverSuggestion => ({
  employeeId: null,
  source: null,
  candidates: [],
  historySince,
  explainKey: null,
  explainParams: {},
  warningKey: null,
});

export function pickDriver(input: SuggestInput): DriverSuggestion {
  const out = empty(input.historySince);

  // 1. План. Ровно один — подставляем; несколько — показываем список и не выбираем:
  //    угадывание здесь дороже пустого поля (две замены на день, два тура у одного).
  if (input.planCandidates.length > 0) {
    out.candidates = input.planCandidates.map((c) => ({
      employeeId: c.employeeId,
      reason: "plan",
      tourNumber: c.tourNumber,
    }));
    if (input.planCandidates.length === 1) {
      const only = input.planCandidates[0];
      out.employeeId = only.employeeId;
      out.source = "plan";
      // «по плану на 12.06; ответственный тура — по состоянию на сегодня»:
      // tours.assigned_employee_id сегодняшний, доска применяет его и к прошлым дням.
      out.explainKey = "incSrcPlanExplain";
      out.explainParams = { date: input.day, tour: only.tourNumber };
    }
    return out;
  }

  // 2. Закрепление.
  if (input.assignmentDriver) {
    out.employeeId = input.assignmentDriver;
    out.source = "assignment";
    out.candidates = [{ employeeId: input.assignmentDriver, reason: "assignment", tourNumber: null }];
    out.explainKey = "incSrcAssignmentExplain";
    out.explainParams = { date: input.day };
    if (input.stammDisplaced) out.warningKey = "incSrcStammDisplaced";
    return out;
  }

  // 3. Нынешний водитель. Подставляем ТОЛЬКО когда журнала нет вовсе: журнал есть,
  //    но на тот момент молчит — значит машина тогда стояла или водитель неизвестен,
  //    и называть сегодняшнего человека значило бы переписать прошлое.
  if (input.currentDriver) {
    out.candidates = [{ employeeId: input.currentDriver, reason: "current", tourNumber: null }];
    if (!input.hasHistory) {
      out.employeeId = input.currentDriver;
      out.source = "current";
      out.explainKey = "incSrcCurrentExplain";
      out.explainParams = { since: input.historySince ?? "" };
    }
    return out;
  }

  return out;
}
