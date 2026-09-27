import { describe, expect, it } from "vitest";
import { dueForArchive, isLeaving, releaseOnFor, type LeavingDates } from "./leaving";

const TODAY = "2026-09-20";

function person(p: Partial<LeavingDates> = {}): LeavingDates {
  return { employed_until: "2026-09-25", termination_type: "employer", archived_at: null, ...p };
}

describe("isLeaving — уволен, но ещё работает", () => {
  it("дата впереди — метка есть", () => {
    expect(isLeaving(person(), TODAY)).toBe(true);
  });

  it("в САМ день увольнения человек ещё работает", () => {
    // Austrittsdatum — последний рабочий день: он в этот день ездит.
    expect(isLeaving(person({ employed_until: TODAY }), TODAY)).toBe(true);
  });

  it("дата прошла — это уже не «увольняется», а «пора в архив»", () => {
    expect(isLeaving(person({ employed_until: "2026-09-19" }), TODAY)).toBe(false);
  });

  it("уже в архиве — метки нет", () => {
    expect(isLeaving(person({ archived_at: "2026-09-19T10:00:00Z" }), TODAY)).toBe(false);
  });

  it("конец срочного договора — не увольнение: основания нет", () => {
    expect(isLeaving(person({ termination_type: null }), TODAY)).toBe(false);
  });
});

describe("dueForArchive — пора архивировать", () => {
  it("день после последнего рабочего", () => {
    expect(dueForArchive(person({ employed_until: "2026-09-19" }), TODAY)).toBe(true);
  });

  it("в сам день увольнения НЕ архивируем: машину и карту не отбирают в смену", () => {
    expect(dueForArchive(person({ employed_until: TODAY }), TODAY)).toBe(false);
  });

  it("дата впереди — ждём", () => {
    expect(dueForArchive(person(), TODAY)).toBe(false);
  });

  it("уже в архиве — второй раз не трогаем", () => {
    expect(dueForArchive(person({ employed_until: "2026-09-01", archived_at: "2026-09-02T10:00:00Z" }), TODAY)).toBe(false);
  });

  it("дата в прошлом БЕЗ основания не архивирует никого", () => {
    // Иначе первая же ночь после выката убрала бы в архив всех, у кого стоит
    // конец срочного договора, — у всех клиентов сразу и без обратного пути.
    expect(dueForArchive(person({ employed_until: "2025-01-31", termination_type: null }), TODAY)).toBe(false);
  });
});

// T3 (/qa 28.09): увольнение задним числом — техника снимается днём после ухода.
describe("releaseOnFor", () => {
  it("дата ухода в прошлом — день после неё", () => {
    expect(releaseOnFor("2026-09-10", "2026-09-28")).toBe("2026-09-11");
    expect(releaseOnFor("2026-02-28", "2026-09-28")).toBe("2026-03-01");
    expect(releaseOnFor("2024-12-31", "2026-09-28")).toBe("2025-01-01");
  });
  it("вчера, сегодня или будущее — сегодня", () => {
    expect(releaseOnFor("2026-09-27", "2026-09-28")).toBe("2026-09-28");
    expect(releaseOnFor("2026-09-28", "2026-09-28")).toBe("2026-09-28");
    expect(releaseOnFor("2026-10-05", "2026-09-28")).toBe("2026-09-28");
  });
  it("нет даты или она нечитаема — сегодня", () => {
    expect(releaseOnFor(null, "2026-09-28")).toBe("2026-09-28");
    expect(releaseOnFor("28.09.2026", "2026-09-28")).toBe("2026-09-28");
  });
});
