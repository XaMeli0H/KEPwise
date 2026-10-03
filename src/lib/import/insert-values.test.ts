import { describe, expect, it } from "vitest";
import { cardValues, employeeValues, policyValues, premiumFromRow, vehicleValues } from "./insert-values";

/**
 * Главный инвариант импорта: файл — единственный источник данных. Если колонки
 * в файле не было, приложение не должно подставлять ни выдуманную константу,
 * ни значение из соседнего поля. Пустое место закрывает значение по умолчанию
 * из миграции — один источник правды, а не два.
 *
 * Поводом стал табельный номер: импорт лепил его из имени («Ilie Zastinceanu»
 * → «ILIEZASTINCE»), и в карточке это выглядело как настоящий номер.
 */
describe("значения вставки берутся только из файла", () => {
  it("у сотрудника с одним именем не появляется ничего лишнего", () => {
    const v = employeeValues("org-1", {}, "Ilie Zastinceanu");
    expect(Object.keys(v).sort()).toEqual(["full_name", "organization_id"]);
  });

  it("Personengruppenschlüssel из файла — трёхзначным кодом, «9» без нулей тоже (Marktzugang E2)", () => {
    expect(employeeValues("org-1", { personengruppe: "109" }, "A B").personengruppe).toBe("109");
    expect(employeeValues("org-1", { personengruppe: "0" }, "A B").personengruppe).toBe("000");
    expect(employeeValues("org-1", {}, "A B").personengruppe).toBeUndefined();
  });

  it("табельный номер не лепится из имени", () => {
    const v = employeeValues("org-1", {}, "Ilie Zastinceanu");
    expect(v.employee_code).toBeUndefined();
  });

  it("у машины с одним госномером не появляется ни пробег, ни класс, ни топливо", () => {
    const v = vehicleValues("org-1", {}, "B-KEP 1001");
    // Статус — единственное осознанное исключение из правила «только из файла»:
    // машины заводят файлом, чтобы они сразу поехали, а умолчание схемы —
    // «на базе». Решение пользователя от 09.09.
    expect(Object.keys(v).sort()).toEqual(["organization_id", "plate_number", "status"]);
    expect(v.status).toBe("active");
  });

  it("статус из файла важнее умолчания", () => {
    expect(vehicleValues("org-1", { status: "in_maintenance" }, "B-KEP 1").status).toBe(
      "in_maintenance",
    );
  });

  it("не выдаёт последнее ТО за текущий пробег", () => {
    // Было: last_service_odometer ?? current_odometer — машина выглядела
    // только что обслуженной, и следующее ТО отодвигалось на целый интервал.
    const v = vehicleValues("org-1", { current_odometer: 120_000 }, "B-KEP 1001");
    expect(v.current_odometer).toBe(120_000);
    expect(v.last_service_odometer).toBeUndefined();
  });

  it("у карты не выдумывается поставщик топлива", () => {
    // Было: provider || "Hoyer" — карта Aral приезжала в базу как Hoyer.
    const v = cardValues("org-1", {}, "7042 1234 5678");
    expect(Object.keys(v).sort()).toEqual(["card_number", "organization_id"]);
  });

  it("заполненное в файле доходит до базы как есть", () => {
    const v = employeeValues(
      "org-1",
      { employee_code: " D-07 ", phone: "+49 170 1", job_role: "accountant", is_flex: true },
      "Ute Berg",
    );
    expect(v).toMatchObject({
      full_name: "Ute Berg",
      employee_code: "D-07",
      phone: "+49 170 1",
      job_role: "accountant",
      is_flex: true,
    });
  });

  it("значение одного поля не подставляется в другое", () => {
    // Ловит целый класс ошибок: любое поле, взявшее чужое значение.
    const r = {
      employee_code: "КОД",
      phone: "ТЕЛЕФОН",
      address: "АДРЕС",
      notes: "ЗАМЕТКИ",
      first_name: "ИМЯ",
      last_name: "ФАМИЛИЯ",
    };
    const v = employeeValues("org-1", r, "ПОЛНОЕ ИМЯ");
    for (const [key, value] of Object.entries(v)) {
      if (typeof value !== "string") continue;
      const source = r[key as keyof typeof r];
      if (source === undefined) continue;
      expect(value, `${key} взял чужое значение`).toBe(source);
    }
  });

  it("должность из файла не проходит, если её нет в списке", () => {
    const v = employeeValues("org-1", { job_role: "ceo" as never }, "Ute Berg");
    expect(v.job_role).toBeUndefined();
  });
});

describe("ноль и «нет» — это данные, а не пустота", () => {
  it("нулевой пробег доезжает до базы", () => {
    // 0 — законное значение: новая машина с завода. Если его отбросить,
    // сработает умолчание схемы — совпадёт случайно, но это уже не данные.
    const v = vehicleValues("org-1", { current_odometer: 0 }, "B-KEP 1");
    expect(v.current_odometer).toBe(0);
  });

  it("«не FLEX» доезжает до базы", () => {
    const v = employeeValues("org-1", { is_flex: false }, "Ute Berg");
    expect(v.is_flex).toBe(false);
  });

  it("нулевой лимит отпуска — это ноль дней, а не «не знаю»", () => {
    const v = employeeValues("org-1", { vacation_days_per_year: 0 }, "Ute Berg");
    expect(v.vacation_days_per_year).toBe(0);
  });

  it("ноль километров вне тура — это ноль, а не «не знаю»", () => {
    // Решение 49: «0» и пустая ячейка — разные вещи. Отбросить ноль значило бы
    // оставить поле пустым и не посчитать по водителю ожидаемый пробег.
    const v = employeeValues("org-1", { extra_km: 0, route_type: "direct_home" }, "Ute Berg");
    expect(v.extra_km).toBe(0);
    expect(v.route_type).toBe("direct_home");
  });

  it("строка из одних пробелов считается пустотой", () => {
    const v = employeeValues("org-1", { phone: "   ", notes: "\t" }, "Ute Berg");
    expect(v.phone).toBeUndefined();
    expect(v.notes).toBeUndefined();
  });

  it("пробелы по краям срезаются, а не уезжают в базу", () => {
    const v = employeeValues("org-1", { phone: "  +49 170 1  " }, "Ute Berg");
    expect(v.phone).toBe("+49 170 1");
  });

  it("госномер берётся из ярлыка строки, если своей колонки нет", () => {
    // plate_number not null и без умолчания — без подстановки машину не завести.
    expect(vehicleValues("org-1", {}, "  B-KEP 7 ").plate_number).toBe("B-KEP 7");
  });
});

describe("полис из строки файла", () => {
  it("пусто в файле — значит писать нечего", () => {
    expect(policyValues({})).toEqual({});
    expect(policyValues({ plate_number: "B-KEP 1", make: "Ford" })).toEqual({});
  });

  it("переносит колонки файла в имена реестра", () => {
    // Цены здесь нет намеренно: она ступень истории взносов, отдельной строкой.
    expect(
      policyValues({
        insurer: "HUK-COBURG",
        policy_number: "VS-4711",
        insurance_kind: "vollkasko",
        insurance_until: "2027-03-31",
        deductible: 500,
        premium: 89.9,
        premium_period: "month",
      }),
    ).toEqual({
      insurer: "HUK-COBURG",
      policy_number: "VS-4711",
      kind: "kfz_vollkasko",
      expires_on: "2027-03-31",
      deductible: 500,
    });
  });

  it("вид полиса получает приставку kfz_: в реестре есть и не машинные виды", () => {
    expect(policyValues({ insurance_kind: "haftpflicht" }).kind).toBe("kfz_haftpflicht");
    expect(policyValues({ insurance_kind: "teilkasko" }).kind).toBe("kfz_teilkasko");
  });

  it("цена уходит отдельной ступенью взноса", () => {
    expect(premiumFromRow({ premium: 89.9, premium_period: "month" })).toEqual({
      amount: 89.9,
      period: "month",
    });
    // Периодичность в файле не указали — считаем годовой, как в шаблоне.
    expect(premiumFromRow({ premium: 1200 })).toEqual({ amount: 1200, period: "year" });
    expect(premiumFromRow({})).toBeNull();
  });

  it("нулевая франшиза — это значение, а не пустота", () => {
    expect(policyValues({ deductible: 0 }).deductible).toBe(0);
  });

  it("одного номера полиса достаточно, чтобы завести полис", () => {
    expect(policyValues({ policy_number: "VS-1" })).toEqual({ policy_number: "VS-1" });
  });
});

describe("норма и лимит карты: 0 — «нет», как в форме (стык 27.09)", () => {
  it("вставка: 0 не пишется (схема требует > 0), число пишется, пусто — не пишется", async () => {
    const { cardValues: cv } = await import("./insert-values");
    const zero = cv("org-1", { consumption_norm: 0, monthly_limit_liters: 0 } as never, "C1");
    expect(zero).not.toHaveProperty("consumption_norm");
    expect(zero).not.toHaveProperty("monthly_limit_liters");
    expect(cv("org-1", { consumption_norm: 9.5, monthly_limit_liters: 300 } as never, "C1")).toMatchObject({
      consumption_norm: 9.5,
      monthly_limit_liters: 300,
    });
  });

  it("обновление: 0 уходит в очистку поля, пусто и число — нет", async () => {
    const { cardAmountClears, cardAmountFromFile } = await import("./insert-values");
    expect(cardAmountFromFile(0)).toBeNull();
    expect(cardAmountFromFile(undefined)).toBeUndefined();
    expect(cardAmountFromFile(12)).toBe(12);
    expect(cardAmountClears({ consumption_norm: 0, monthly_limit_liters: 250 })).toEqual({ consumption_norm: null });
    expect(cardAmountClears({})).toEqual({});
  });

  it("импорт обновления карты проводит 0 через очистку", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("src/lib/actions/import.ts", "utf8");
    expect(src).toContain("cardAmountFromFile(r.consumption_norm)");
    expect(src).toContain("cardAmountFromFile(r.monthly_limit_liters)");
    expect(src).toContain("...cardAmountClears(r)");
  });
});

/**
 * «В парке с» (210) в файле с 03.10: у импортированного парка даты нет, и лист
 * «Использование машин» считал машину с даты заведения — прошлые месяцы пусты.
 * Обе ветки записи берут поле из vehicleValues; пустая ячейка его не стирает:
 * снятая дата вернула бы отсчёт «с заведения» молча.
 */
describe("машина: «В парке с» из файла", () => {
  it("вставка и обновление пишут дату, пустая ячейка — ничего", async () => {
    const { vehicleUpdatePatch } = await import("./insert-values");
    const { clearPatch } = await import("./clearing");
    expect(vehicleValues("org-1", { in_fleet_since: "2024-03-01" }, "K-AB 1").in_fleet_since).toBe("2024-03-01");
    expect(vehicleUpdatePatch({ plate_number: "K-AB 1", in_fleet_since: "2024-03-01" }).in_fleet_since).toBe("2024-03-01");
    expect(vehicleValues("org-1", {}, "K-AB 1")).not.toHaveProperty("in_fleet_since");
    expect(vehicleUpdatePatch({ plate_number: "K-AB 1" })).not.toHaveProperty("in_fleet_since");
    expect(clearPatch("vehicles", ["in_fleet_since"])).toEqual({});
  });
});
