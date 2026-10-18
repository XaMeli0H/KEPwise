import { describe, expect, it } from "vitest";
import { planRollback, restorePatch, rollbackBlock, rowWrite, ROW_MISSING_KEY, type SnapshotRow } from "./rollback";
import { t } from "@/lib/i18n/messages";

const IMPORTED_AT = "2026-09-10T10:00:00.000Z";

/** Снимок обновлённой записи: прежние значения есть, значит её вернут. */
function updated(record_id: string, table = "employees"): SnapshotRow {
  return { table, record_id, before: { full_name: "Ion Popescu" } };
}

/** Снимок созданной импортом записи: прежних значений не было. */
function created(record_id: string, table = "employees"): SnapshotRow {
  return { table, record_id, before: null };
}

describe("план отката импорта", () => {
  it("пустой список снимков даёт пустой план", () => {
    const plan = planRollback([], new Map(), IMPORTED_AT);
    expect(plan).toEqual({ restore: [], archive: [], editedAfter: 0 });
  });

  it("созданные импортом записи уходят в архив, а не в восстановление", () => {
    // Удаления в проекте нет: у созданного импортом сотрудника уже может быть
    // отмечена выданная одежда, и физическое удаление унесло бы и её.
    const snapshots = [created("e1"), created("e2")];
    const plan = planRollback(snapshots, new Map(), IMPORTED_AT);
    expect(plan.archive).toEqual(snapshots);
    expect(plan.restore).toEqual([]);
  });

  it("обновлённые записи уходят в восстановление вместе с прежними значениями", () => {
    const snapshots = [updated("e1"), updated("e2")];
    const plan = planRollback(snapshots, new Map(), IMPORTED_AT);
    expect(plan.restore).toEqual(snapshots);
    expect(plan.archive).toEqual([]);
    expect(plan.restore[0].before).toEqual({ full_name: "Ion Popescu" });
  });

  it("смесь созданных и обновлённых разводится по двум спискам без потерь", () => {
    const snapshots = [updated("e1"), created("e2"), updated("e3"), created("e4")];
    const plan = planRollback(snapshots, new Map(), IMPORTED_AT);
    expect(plan.restore.map((s) => s.record_id)).toEqual(["e1", "e3"]);
    expect(plan.archive.map((s) => s.record_id)).toEqual(["e2", "e4"]);
    expect(plan.restore.length + plan.archive.length).toBe(snapshots.length);
  });

  it("правка после импорта считается", () => {
    const plan = planRollback(
      [updated("e1"), updated("e2"), updated("e3")],
      new Map([
        ["e1", "2026-09-11T08:30:00.000Z"],
        ["e2", IMPORTED_AT],
        ["e3", "2026-09-10T10:00:00.001Z"],
      ]),
      IMPORTED_AT,
    );
    expect(plan.editedAfter).toBe(2);
  });

  it("правка ровно в момент импорта не считается правкой после него", () => {
    // Это сам импорт: он и проставил updated_at. Иначе предупреждение назвало бы
    // все затронутые строки — и человек перестал бы ему верить.
    const plan = planRollback([updated("e1")], new Map([["e1", IMPORTED_AT]]), IMPORTED_AT);
    expect(plan.editedAfter).toBe(0);
  });

  it("запись, которой нет в updatedAt, не роняет расчёт и не считается правленой", () => {
    const snapshots = [updated("e1"), updated("gone")];
    const plan = planRollback(snapshots, new Map([["e1", IMPORTED_AT]]), IMPORTED_AT);
    expect(plan.editedAfter).toBe(0);
    // Из восстановления её не выбрасываем: она может быть просто в архиве.
    expect(plan.restore.map((s) => s.record_id)).toEqual(["e1", "gone"]);
  });

  it("правка созданной импортом записи тоже попадает в предупреждение", () => {
    // Архивация унесёт и эту правку — про неё нужно предупредить так же.
    const plan = planRollback(
      [created("e1")],
      new Map([["e1", "2026-09-12T09:00:00.000Z"]]),
      IMPORTED_AT,
    );
    expect(plan.archive).toHaveLength(1);
    expect(plan.editedAfter).toBe(1);
  });

  it("несколько таблиц вперемешку не путаются между собой", () => {
    const snapshots = [
      updated("e1", "employees"),
      created("v1", "vehicles"),
      updated("c1", "fuel_cards"),
      created("e2", "employees"),
      updated("v2", "vehicles"),
    ];
    const plan = planRollback(
      snapshots,
      new Map([
        ["e1", "2026-09-11T00:00:00.000Z"],
        ["v1", IMPORTED_AT],
        ["c1", IMPORTED_AT],
        ["v2", "2026-09-11T00:00:00.000Z"],
      ]),
      IMPORTED_AT,
    );
    expect(plan.restore.map((s) => [s.table, s.record_id])).toEqual([
      ["employees", "e1"],
      ["fuel_cards", "c1"],
      ["vehicles", "v2"],
    ]);
    expect(plan.archive.map((s) => [s.table, s.record_id])).toEqual([
      ["vehicles", "v1"],
      ["employees", "e2"],
    ]);
    expect(plan.editedAfter).toBe(2);
  });

  it("время сравнивается как момент, а не как строка", () => {
    // Postgres отдаёт `+00:00` и микросекунды, а импорт помечен `Z` — посимвольное
    // сравнение назвало бы правкой то, что произошло раньше импорта.
    const plan = planRollback(
      [updated("e1"), updated("e2")],
      new Map([
        ["e1", "2026-09-10T09:59:59.999999+00:00"],
        ["e2", "2026-09-10T12:00:00+02:00"], // ровно момент импорта в другой зоне
      ]),
      IMPORTED_AT,
    );
    expect(plan.editedAfter).toBe(0);
  });

  it("нечитаемая отметка времени не считается правкой и не роняет расчёт", () => {
    const plan = planRollback([updated("e1")], new Map([["e1", "—"]]), IMPORTED_AT);
    expect(plan.editedAfter).toBe(0);
  });

  it("исходный список снимков не меняется", () => {
    // План уходит в диалог подтверждения и в применение — общий объект,
    // испорченный сортировкой на месте, разошёлся бы с показанным числом.
    const snapshots = [created("e2"), updated("e1")];
    const copy = structuredClone(snapshots);
    planRollback(snapshots, new Map(), IMPORTED_AT);
    expect(snapshots).toEqual(copy);
  });
});

describe("rollbackBlock — можно ли ещё откатывать", () => {
  const now = new Date("2026-09-10T12:00:00.000Z");

  it("свежую загрузку откатить можно", () => {
    expect(
      rollbackBlock({ created_at: "2026-09-09T08:00:00+00:00", rolled_back_at: null }, now),
    ).toBeNull();
  });

  it("уже откаченную второй раз не откатываем", () => {
    // Повторный откат вернул бы значения, снятые ПЕРЕД импортом, поверх уже
    // восстановленных — и затёр бы всё, что человек сделал после отката.
    expect(
      rollbackBlock(
        { created_at: "2026-09-09T08:00:00+00:00", rolled_back_at: "2026-09-09T09:00:00+00:00" },
        now,
      ),
    ).toBe("already");
  });

  it("после тридцати дней кнопки нет", () => {
    expect(
      rollbackBlock({ created_at: "2026-08-10T11:00:00+00:00", rolled_back_at: null }, now),
    ).toBe("expired");
  });

  it("ровно на границе тридцати дней ещё можно", () => {
    expect(
      rollbackBlock({ created_at: "2026-08-11T12:00:00.000Z", rolled_back_at: null }, now),
    ).toBeNull();
  });

  it("«уже откачено» важнее срока: причина должна быть честной", () => {
    expect(
      rollbackBlock(
        { created_at: "2026-01-01T00:00:00+00:00", rolled_back_at: "2026-01-02T00:00:00+00:00" },
        now,
      ),
    ).toBe("already");
  });

  it("нечитаемая дата загрузки закрывает откат, а не открывает", () => {
    expect(rollbackBlock({ created_at: "не дата", rolled_back_at: null }, now)).toBe("expired");
  });
});

describe("rowWrite: ноль строк без ошибки — не «возвращено» (M9, 27.09)", () => {
  it("строка записана", () => {
    expect(rowWrite([{ id: "a" }], null)).toBe("written");
  });

  it("ноль строк без ошибки — отказ политики или строку удалили", () => {
    expect(rowWrite([], null)).toBe("missing");
    expect(rowWrite(null, null)).toBe("missing");
  });

  it("ошибка базы важнее пустого ответа", () => {
    expect(rowWrite(null, { message: "boom" })).toBe("failed");
  });

  it("ключ объяснения есть в словаре", () => {
    expect(t("ru", ROW_MISSING_KEY)).not.toBe(ROW_MISSING_KEY);
  });
});

describe("restorePatch — откат через смену схемы (/qa 01.10: адрес до 215 одной строкой)", () => {
  const SKIP = new Set(["id", "organization_id", "created_at", "updated_at"]);

  it("снимок до 215: address есть, address_* нет — три колонки разбираются из строки", () => {
    const patch = restorePatch("employees", { id: "e1", full_name: "Ion", address: "Hansastr. 4, 12345 Berlin" }, SKIP);
    expect(patch).toEqual({
      full_name: "Ion",
      address: "Hansastr. 4, 12345 Berlin",
      address_street: "Hansastr. 4",
      address_postal_code: "12345",
      address_city: "Berlin",
    });
  });

  it("пустой или null адрес в старом снимке — три колонки пустые (адреса не было)", () => {
    expect(restorePatch("employees", { address: null }, SKIP)).toMatchObject({
      address_street: "",
      address_postal_code: "",
      address_city: "",
    });
  });

  it("неразборчивая строка — целиком в улицу, как в миграции 215", () => {
    expect(restorePatch("employees", { address: "bei Müller" }, SKIP)).toMatchObject({
      address_street: "bei Müller",
      address_postal_code: "",
      address_city: "",
    });
  });

  it("снимок после 215 — колонки из снимка как есть, ничего не разбираем", () => {
    const before = { address: "", address_street: "Am Speicher 2", address_postal_code: "10115", address_city: "Berlin" };
    expect(restorePatch("employees", before, SKIP)).toEqual(before);
  });

  it("не сотрудники и служебные колонки — как раньше", () => {
    expect(restorePatch("vehicles", { id: "v1", address: "x", plate_number: "B-X 1" }, SKIP)).toEqual({
      address: "x",
      plate_number: "B-X 1",
    });
  });

  it("снимок машины до 270: gls_tour_number возвращается в client_tour_number", () => {
    const patch = restorePatch("vehicles", { id: "v1", plate_number: "B-KW 1", gls_tour_number: "T12" }, SKIP);
    expect(patch).toEqual({ plate_number: "B-KW 1", client_tour_number: "T12" });
    expect(patch).not.toHaveProperty("gls_tour_number");
  });
});
