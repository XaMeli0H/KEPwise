import { describe, expect, it } from "vitest";
import { worktimeReminders } from "./worktime-block";
import { reminderTitle } from "./detail";
import { t } from "@/lib/i18n/messages";

const base = { oldestMonth: "2026-02", today: "2028-02-10", canWrite: true };

describe("напоминание «учёт времени удалится через 30 дней»", () => {
  it("в окне предупреждения — одна жёлтая строка с ключом worktime-retention-<месяц>", () => {
    const [r, ...rest] = worktimeReminders(base);
    expect(rest).toEqual([]);
    expect(r.key).toBe("worktime-retention-2026-02");
    expect(r.category).toBe("worktime");
    expect(r.severity).toBe("yellow");
    expect(r.actionRequired).toBe(true);
    expect(r.href).toBe("/worktime?month=2026-02");
    expect(r.titleDate).toBe("2028-03-01");
  });

  it("данных нет — пусто", () => {
    expect(worktimeReminders({ ...base, oldestMonth: null })).toEqual([]);
  });

  it("до окна (30.01.2028) — строки нет, с 31.01 — есть", () => {
    expect(worktimeReminders({ ...base, today: "2028-01-30" })).toEqual([]);
    expect(worktimeReminders({ ...base, today: "2028-01-31" })).toHaveLength(1);
  });

  it("срок вышел (ночной обход ещё не прошёл) — строки нет: удалять уже нечего предлагать выгрузить", () => {
    expect(worktimeReminders({ ...base, today: "2028-03-01" })).toEqual([]);
  });

  it("свежий месяц — пусто", () => {
    expect(worktimeReminders({ ...base, oldestMonth: "2026-10", today: "2026-10-07" })).toEqual([]);
  });

  it("подписка «только чтение» — скачать месяц можно (это чтение): строка зовёт «Скачать», не «после оплаты»", () => {
    const [r] = worktimeReminders({ ...base, canWrite: false });
    expect(r.actionRequired).toBe(true);
    expect(r.detailKey).toBe("remWorktimeRetentionPaid");
    expect(t("ru", "remWorktimeRetentionPaid")).toContain("«Скачать»");
    expect(t("ru", "remWorktimeRetentionPaid")).not.toContain("после оплаты");
  });

  it("адресаты с правом `worktime` — alsoUserIds; пусто — ключа нет", () => {
    expect(worktimeReminders({ ...base, alsoUserIds: ["u1", "u2"] })[0].alsoUserIds).toEqual(["u1", "u2"]);
    expect(worktimeReminders({ ...base, alsoUserIds: [] })[0]).not.toHaveProperty("alsoUserIds");
  });

  it("заголовок называет месяц и день удаления", () => {
    const [r] = worktimeReminders(base);
    const title = reminderTitle(r, "de");
    expect(title).toContain("02.2026");
    expect(title).toContain("01.03.2028");
  });
});
