// src/lib/briefings/held-at.ts — момент, когда инструктаж прошёл на самом деле
// (решение владельца 28.09, DT2).
//
// Бумажный лист закрывает подпись проводившего: собрав подписи всех, он
// ставит дату и время беседы — для истории до KEPwise прошлые. Подписи «на
// бумаге» получают этот момент в Nachweis (без «nachgeholt am»), а день
// загрузки скана остаётся служебной пометкой.
//
// Человек вводит «дату и время» в поясе ОРГАНИЗАЦИИ (не браузера и не
// сервера: сервер на Vercel живёт в UTC). Эта функция переводит их в момент
// (ISO UTC). Чистая: часы не читает, пояс приходит параметром.
import { tzOffsetMinutes } from "@/lib/i18n/datetime";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Разобрать дату и время (местные для пояса `tz`) в момент ISO; неверный ввод — null. */
export function heldAtIso(date: string, time: string, tz: string | null | undefined): string | null {
  if (typeof date !== "string" || typeof time !== "string") return null;
  if (!DATE_RE.test(date) || !TIME_RE.test(time)) return null;
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const asUtc = Date.UTC(y, m - 1, d, hh, mm);
  // Календарная проверка: 2026-02-30 Date.UTC молча переносит на март.
  const check = new Date(asUtc);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
  const zone = tz || "Europe/Berlin";
  // Смещение пояса в этот момент (летнее/зимнее время): первая прикидка по
  // «как если бы UTC», вторая — по уже сдвинутому моменту (на границе
  // перехода они расходятся на час).
  const first = asUtc - tzOffsetMinutes(zone, new Date(asUtc)) * 60_000;
  const second = asUtc - tzOffsetMinutes(zone, new Date(first)) * 60_000;
  return new Date(second).toISOString();
}

/**
 * Проверка момента проведения: не в будущем (5 минут на расхождение часов —
 * столько же даёт страж базы) и дата не позже «сегодня» организации.
 */
export function heldAtProblem(
  heldIso: string | null,
  date: string,
  today: string,
  now: Date,
): "invalid" | "future" | null {
  if (!heldIso) return "invalid";
  if (date > today) return "future";
  if (Date.parse(heldIso) > now.getTime() + 5 * 60_000) return "future";
  return null;
}
