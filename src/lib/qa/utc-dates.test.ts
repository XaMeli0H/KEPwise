// Сторож против даты в UTC там, где нужна дата пользователя.
//
// `new Date().toISOString().slice(0, 10)` возвращает UTC. С полуночи до двух
// часов ночи по Берлину это ВЧЕРАШНЕЕ число. Ошибка не видна днём и не видна
// в тестах: она проявляется ночью, у живого человека. Один раз уже проявилась
// — период занятости заводился вчерашним днём, а перевод на контракт получал
// дату раньше начала стажировки и отказывал тому, кто всё сделал правильно.
//
// Правильный способ — `todayIn(tz)` из `src/lib/i18n/datetime.ts`: он берёт
// часовой пояс организации.
//
// Скрипты (`scripts/`) сторож тоже смотрит: их дата уезжает на лендинг — съёмка
// скриншотов в ночь с пятницы на субботу брала неделю на семь дней раньше, чем
// показывает продукт, и кадр Tourenplanung выходил пустым.
//
// Мест со старым способом сейчас много, и переписать их все разом — отдельная
// работа. Поэтому сторож не требует нуля: он фиксирует ДОЛГ в
// `qa/utc-date-debt.txt` и следит, чтобы он не рос. Новый файл с UTC-датой
// уронит этот тест; исправленный файл надо убрать из списка.

import { describe, expect, it } from "vitest";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

const PATTERN = "new Date().toISOString().slice(0, 10)";

function filesWithUtcDate(): string[] {
  const out = execSync(
    `grep -rln --include=*.ts --include=*.tsx -F ${JSON.stringify(PATTERN)} src scripts || true`,
    { encoding: "utf8" },
  );
  return out
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .filter((f) => !f.includes(".test."))
    .sort();
}

const debt = readFileSync("qa/utc-date-debt.txt", "utf8")
  .split("\n")
  .map((l) => l.trim())
  .filter(Boolean)
  .sort();

describe("дата пользователя не берётся в UTC", () => {
  it("новых мест с UTC-датой не появилось", () => {
    const current = filesWithUtcDate();
    const added = current.filter((f) => !debt.includes(f));
    expect(
      added,
      `Дата пользователя взята в UTC. С полуночи до двух ночи по Берлину это вчерашнее число.\n` +
        `Используй todayIn(tz) из src/lib/i18n/datetime.ts — часовой пояс лежит в организации.\n` +
        `Новые файлы:\n${added.join("\n")}`,
    ).toEqual([]);
  });

  it("список долга не устарел: исправленные файлы убраны из него", () => {
    const current = filesWithUtcDate();
    const stale = debt.filter((f) => !current.includes(f));
    expect(
      stale,
      `Эти файлы больше не берут дату в UTC — убери их из qa/utc-date-debt.txt,\n` +
        `иначе список перестанет показывать реальный размер долга:\n${stale.join("\n")}`,
    ).toEqual([]);
  });
});
