// Правило отложенного увольнения. Ошибка здесь стоит дорого в обе стороны:
// поторопимся — человек исчезнет из списка в свою последнюю смену с машиной и
// картой на руках; опоздаем — уволенный останется в штате и в расчётах.
import { describe, it, expect } from "vitest";
import { dismissalMode, isLeavingSoon } from "./dismissal-schedule";

describe("dismissalMode", () => {
  it("дата в будущем — увольнение откладывается", () => {
    expect(dismissalMode("2026-10-05", "2026-09-20")).toBe("scheduled");
  });

  it("последний рабочий день включительно: в этот день ещё работает", () => {
    // «Уволен по 30.09» тридцатого ещё выходит на смену — архив первого.
    expect(dismissalMode("2026-09-20", "2026-09-20")).toBe("archive_now");
  });

  it("день настал — архивируем", () => {
    expect(dismissalMode("2026-09-19", "2026-09-20")).toBe("archive_now");
  });

  it("даты нет — архивируем сразу, как раньше", () => {
    // Архив без увольнения (откат импорта) обязан работать по-прежнему.
    expect(dismissalMode(null, "2026-09-20")).toBe("archive_now");
    expect(dismissalMode(undefined, "2026-09-20")).toBe("archive_now");
  });
});

describe("isLeavingSoon", () => {
  it("уже в архиве — не «уходит», а ушёл", () => {
    const gone = { archived_at: "2026-09-01T10:00:00Z", employed_until: "2026-12-31" };
    expect(isLeavingSoon(gone, "2026-09-20")).toBe(false);
  });

  it("работающий с будущей датой — уходит", () => {
    expect(isLeavingSoon({ archived_at: null, employed_until: "2026-10-05" }, "2026-09-20")).toBe(true);
  });

  it("работающий без даты — обычный сотрудник", () => {
    expect(isLeavingSoon({ archived_at: null, employed_until: null }, "2026-09-20")).toBe(false);
  });

  it("дата прошла, а архива нет — не «уходит»: его должен убрать ночной проход", () => {
    // Такое состояние возможно между наступлением даты и ночным проходом.
    // Помечать его «уходит такого-то» было бы враньём: день уже прошёл.
    expect(isLeavingSoon({ archived_at: null, employed_until: "2026-09-19" }, "2026-09-20")).toBe(false);
  });
});
