// Гард действий по ДТП: без права `incidents` ни одно действие не должно
// тронуть ни базу, ни бакет. Supabase — записывающая заглушка (образец —
// fines.guard.test.ts), права мокаются на уровне auth/session.
//
// Почему это сторож, а не формальность: экшенов здесь пятнадцать, потому что
// каждый шаг потока «на обочине» сохраняется отдельно (спек § 5.2). Шестнадцатый,
// дописанный через месяц, забытый `await` перед проверкой прав не поймает ни
// сборка, ни типы — а машины, люди и акты повреждений читаются СЛУЖЕБНЫМ
// клиентом, который RLS не спрашивает.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { table: string; op: string };
const calls: Call[] = [];
const storageCalls: string[] = [];
const lookupCalls: string[] = [];
const buildCalls: string[] = [];

/**
 * Состояние обязательного шага «Повреждения», которым заглушка отвечает на
 * запрос damageStep: отметка «своих повреждений нет» и привязанные акты.
 * По умолчанию шаг ОТКРЫТ — это состояние только что заведённого ДТП.
 */
let noOwnDamageAt: string | null = null;
/** Отметка «Фото нет» (185) — второй способ закрыть шаг «Фото». */
let noPhotosAt: string | null = null;
let linkedActs: { id: string }[] = [];

/**
 * Число снимков ДТП (185), которым заглушка отвечает на счётчик `head: true`.
 * По умолчанию снимков НЕТ — состояние только что заведённого ДТП.
 */
let photos = 0;

/** Даты исхода в строке, которую отдаёт заглушка: порядок двух дат сторожится ими. */
let reportedOn: string | null = null;
let settledOn: string | null = null;

let canEdit = false;
let hasAccess = false;
/** `origin` акта повреждений в ответе заглушки (237): 'transfer' — снимок передачи. */
let actOrigin: "inspection" | "transfer" = "inspection";

/** Строка, которую заглушка отдаёт на любой запрос: своё живое ДТП своей фирмы. */
const ROW = {
  id: "a1",
  vehicle_id: "v1",
  occurred_at: "2026-06-12T21:50:00Z",
  voided_at: null,
  insurer_reported_on: null,
  settled_on: null,
  status: "submitted",
};

function fakeDb() {
  return {
    from(table: string) {
      const record = (op: string) => calls.push({ table, op });
      // `.maybeSingle()` отдаёт ОБЪЕКТ, остальное — массив: экшены различают эти
      // формы (`before.occurred_at` против `data[0].vehicle_id`), и заглушка,
      // которая везде отдаёт массив, молча проверяла бы не тот путь.
      let one = false;
      const builder = {
        select: () => { record("select"); return builder; },
        insert: () => { record("insert"); return builder; },
        update: () => { record("update"); return builder; },
        delete: () => { record("delete"); return builder; },
        eq: () => builder,
        is: () => builder,
        not: () => builder,
        in: () => builder,
        order: () => builder,
        range: () => builder,
        single: () => { one = true; return builder; },
        maybeSingle: () => { one = true; return builder; },
        upsert: () => { record("upsert"); return builder; },
        then: (resolve: (r: { data: unknown; error: null; count: number }) => unknown) =>
          resolve({
            count: photos,
            data: one
              ? {
                  ...ROW,
                  origin: actOrigin,
                  insurer_reported_on: reportedOn,
                  settled_on: settledOn,
                  no_own_damage_at: noOwnDamageAt,
                  no_photos_at: noPhotosAt,
                  acts: linkedActs,
                }
              : [ROW],
            error: null,
          }),
      };
      return builder;
    },
    storage: {
      from: () => ({
        upload: async () => { storageCalls.push("upload"); return { error: null }; },
        remove: async () => { storageCalls.push("remove"); return { error: null }; },
      }),
    },
  };
}

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeDb() }));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: vi.fn() }));
vi.mock("@/lib/activity/track-server", () => ({ trackAction: vi.fn() }));
// Сборка бланка подменяется целиком: здесь предмет проверки — ДОШЁЛ ли экшен до
// неё, а рендер PDF со шрифтами и картинками проверяется не сторожем прав.
vi.mock("@/lib/reports/unfallbericht/build-server", () => ({
  buildUnfallberichtFile: vi.fn(async () => {
    buildCalls.push("build");
    return { path: "org-1/accidents/a1/report.pdf", builtAt: "2026-09-20T10:00:00Z", photoIds: [] };
  }),
}));
// Служебное чтение подменяем целиком: свой гард у него проверен в lookup-server,
// здесь важно, что без права до него вообще не доходит вызов.
vi.mock("@/lib/incidents/lookup-server", async (importOriginal) => ({
  // Гарды раздела живут в этом же модуле — их берём настоящими, подменяем только чтение.
  ...(await importOriginal<typeof import("@/lib/incidents/lookup-server")>()),
  assertOwnVehicle: vi.fn(async () => { lookupCalls.push("vehicle"); }),
  assertOwnEmployee: vi.fn(async () => { lookupCalls.push("employee"); }),
  incidentsPolicies: vi.fn(async () => {
    lookupCalls.push("policies");
    return [{
      id: "p1", scope: "vehicle", vehicle_id: "v1", kind: "kfz_vollkasko",
      status: "active", expires_on: null, insurer: "HDI", policy_number: "X-1",
      deductible: 500,
    }];
  }),
  suggestDriverAt: vi.fn(async () => {
    lookupCalls.push("driver");
    return {
      employeeId: null, source: null, candidates: [], historySince: null,
      explainKey: null, explainParams: {}, warningKey: null,
    };
  }),
}));
vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => ({
    userId: "u1",
    profile: { locale: "ru" },
    organization: { id: "org-1", timezone: "Europe/Berlin" },
    membership: { module_access: {} },
    isPlatformAdmin: false,
  }),
  hasOrgContext: () => true,
  // Отказ гарда правки (U3): в этих тестах общего режима нет — код как есть.
  refuseEdit: (_s: unknown, code = "Forbidden") => Object.assign(new Error(code), { name: "ActionError", digest: code }),
  editRefusalCode: (_s: unknown, code = "Forbidden") => code,
  canEditModule: () => canEdit,
  hasModuleAccess: () => hasAccess,
}));

const {
  createAccident,
  updateAccidentPlace,
  updateAccidentParty,
  updateAccidentWitnesses,
  updateAccidentCircumstances,
  setAccidentDriver,
  setAccidentFault,
  signAccident,
  linkDamageAct,
  unlinkDamageAct,
  setNoOwnDamage,
  setAccidentNoPhotos,
  clearAccidentNoPhotos,
  buildUnfallbericht,
  setAccidentInsurance,
  setAccidentDates,
  voidAccident,
  unvoidAccident,
  suggestAccidentDriver,
  suggestAccidentInsurer,
  addAccidentPhoto,
  setAccidentPhotoKind,
  deleteAccidentPhoto,
} = await import("./accidents");

/** Путь снимка, который браузер положил бы в папку этого ДТП. */
const PHOTO_PATH = "org-1/incidents/accidents/a1/photos/1-x.jpg";

/** Заполненная форма нового ДТП — чтобы отказ был точно по праву, а не по полям. */
function accidentForm(): FormData {
  const form = new FormData();
  form.set("vehicle_id", "v1");
  form.set("occurred_at", "2026-06-12T23:50");
  return form;
}

/** Каждая запись раздела ровно один раз — список и есть предмет сторожа. */
function writeCalls(): Array<() => Promise<unknown>> {
  return [
    () => createAccident(accidentForm()),
    () => updateAccidentPlace("a1", accidentForm()),
    () => updateAccidentParty("a1", new FormData()),
    () => updateAccidentWitnesses("a1", [{ name: "Meier", contact: "0170" }]),
    () => updateAccidentCircumstances("a1", new FormData()),
    () => setAccidentDriver("a1", "e1"),
    () => setAccidentFault("a1", "ours"),
    () => signAccident("a1", "driver", "data:image/png;base64,QQ==", "Petru"),
    () => linkDamageAct("a1", "i1"),
    () => unlinkDamageAct("a1", "i1"),
    () => setNoOwnDamage("a1", true),
    () => setAccidentNoPhotos("a1", "виновник скрылся"),
    () => clearAccidentNoPhotos("a1"),
    () => buildUnfallbericht("a1"),
    () => setAccidentInsurance("a1", new FormData()),
    () => setAccidentDates("a1", "insurer_reported_on", "2026-06-13"),
    () => voidAccident("a1", "не та машина"),
    () => unvoidAccident("a1"),
    () => addAccidentPhoto("a1", { path: PHOTO_PATH, kind: null, takenLocal: null, takenOffset: null }),
    () => setAccidentPhotoKind("a1", "ph1", "scene"),
    () => deleteAccidentPhoto("a1", "ph1"),
  ];
}

beforeEach(() => {
  calls.length = 0;
  storageCalls.length = 0;
  lookupCalls.length = 0;
  buildCalls.length = 0;
  noOwnDamageAt = null;
  noPhotosAt = null;
  linkedActs = [];
  photos = 0;
  reportedOn = null;
  settledOn = null;
  canEdit = false;
  hasAccess = false;
  actOrigin = "inspection";
});

describe("без права «ДТП и штрафы» действие не трогает данные", () => {
  it("запись отказывает с Forbidden и не зовёт ни базу, ни бакет, ни служебное чтение", async () => {
    for (const call of writeCalls()) {
      await expect(call()).rejects.toMatchObject({ digest: "Forbidden" });
    }
    expect(calls).toEqual([]);
    expect(storageCalls).toEqual([]);
    expect(lookupCalls).toEqual([]);
    expect(buildCalls).toEqual([]);
  });

  it("подсказки без модуля тоже отказывают", async () => {
    await expect(suggestAccidentDriver("v1", "2026-06-12T23:50")).rejects.toMatchObject({
      digest: "Forbidden",
    });
    await expect(suggestAccidentInsurer("v1", "ours")).rejects.toMatchObject({
      digest: "Forbidden",
    });
    expect(calls).toEqual([]);
    expect(lookupCalls).toEqual([]);
  });
});

describe("права «просмотр» хватает на чтение и не хватает на запись", () => {
  beforeEach(() => {
    hasAccess = true;
    canEdit = false;
  });

  it("любая запись — Forbidden, база не тронута", async () => {
    for (const call of writeCalls()) {
      await expect(call()).rejects.toMatchObject({ digest: "Forbidden" });
    }
    expect(calls).toEqual([]);
    expect(storageCalls).toEqual([]);
  });

  it("подсказка водителя и подсказка полиса проходят", async () => {
    await expect(suggestAccidentDriver("v1", "2026-06-12T23:50")).resolves.toMatchObject({
      employeeId: null,
    });
    // Снимок франшизы приходит вместе с полисом: полис могут продлить с другой
    // Selbstbeteiligung между показом и сохранением.
    await expect(suggestAccidentInsurer("v1", "ours")).resolves.toMatchObject({
      policyId: "p1",
      deductible: 500,
    });
  });
});

describe("с правом правки действие доходит до базы", () => {
  beforeEach(() => {
    hasAccess = true;
    canEdit = true;
  });

  it("акт повреждений привязывается к ДТП", async () => {
    await linkDamageAct("a1", "i1");
    expect(calls.some((c) => c.table === "accident_damage_inspections" && c.op === "insert")).toBe(true);
  });

  it("снимок повреждений, перенесённый передачей из связанной фирмы, — не акт: отказ, связи нет", async () => {
    actOrigin = "transfer";
    await expect(linkDamageAct("a1", "i1")).rejects.toMatchObject({ digest: "act_carried_snapshot" });
    expect(calls.some((c) => c.table === "accident_damage_inspections" && c.op === "insert")).toBe(false);
  });

  it("место сохраняется", async () => {
    await updateAccidentPlace("a1", accidentForm());
    expect(calls.some((c) => c.table === "accidents" && c.op === "update")).toBe(true);
  });

  it("одна координата без второй до базы не доходит", async () => {
    const form = new FormData();
    form.set("lat", "52.52");
    await expect(updateAccidentPlace("a1", form)).rejects.toMatchObject({
      digest: "invalid_coords",
    });
    expect(calls).toEqual([]);
  });

  it("номер дела полиции без вызова полиции — отказ, а не сохранение наполовину", async () => {
    const form = new FormData();
    form.set("police_case_number", "ST/123456");
    await expect(updateAccidentCircumstances("a1", form)).rejects.toMatchObject({
      digest: "police_case_without_police",
    });
    expect(calls).toEqual([]);
  });

  it("одиннадцатый свидетель — отказ словами, а не молчаливое обрезание", async () => {
    const many = Array.from({ length: 11 }, (_, i) => ({ name: `Zeuge ${i}`, contact: "0170" }));
    await expect(updateAccidentWitnesses("a1", many)).rejects.toMatchObject({
      digest: "too_many_witnesses",
    });
    expect(calls).toEqual([]);
  });

  it("выдуманное поле даты до базы не доходит", async () => {
    await expect(
      setAccidentDates("a1", "voided_at" as never, "2026-06-13"),
    ).rejects.toMatchObject({ digest: "invalid_field" });
    expect(calls).toEqual([]);
  });

  it("«урегулировано» без сообщения страховой — отказ", async () => {
    await expect(setAccidentDates("a1", "settled_on", "2026-06-13")).rejects.toMatchObject({
      digest: "settle_needs_report",
    });
    expect(calls.some((c) => c.op === "update")).toBe(false);
  });

  it("пометка «ошибочный» без причины — отказ", async () => {
    await expect(voidAccident("a1", "   ")).rejects.toMatchObject({ digest: "reason_required" });
    expect(calls).toEqual([]);
  });

  // Обратный путь у пометки. Без него «пометил с обочины по чужой подсказке»
  // означало бы навсегда: подписи, акты и собранный бланк заново не заводятся.
  it("возврат в работу доходит до базы", async () => {
    await unvoidAccident("a1");
    expect(calls.some((c) => c.table === "accidents" && c.op === "update")).toBe(true);
  });

  // Порядок двух дат (находка 20.09): «урегулировано 3-го, сообщено 10-го» —
  // обычная опечатка в месяце, и молча принятая она ломает весь отсчёт сроков.
  it("урегулирование раньше сообщения страховой — отказ", async () => {
    reportedOn = "2026-06-20";
    await expect(setAccidentDates("a1", "settled_on", "2026-06-13")).rejects.toMatchObject({
      digest: "settle_before_report",
    });
    expect(calls.some((c) => c.op === "update")).toBe(false);
  });

  it("сообщение страховой нельзя сдвинуть за дату урегулирования", async () => {
    reportedOn = "2026-06-14";
    settledOn = "2026-06-20";
    await expect(setAccidentDates("a1", "insurer_reported_on", "2026-06-25")).rejects.toMatchObject({
      digest: "settle_before_report",
    });
    expect(calls.some((c) => c.op === "update")).toBe(false);
  });

  it("в том же порядке обе даты проходят", async () => {
    reportedOn = "2026-06-13";
    await setAccidentDates("a1", "settled_on", "2026-06-20");
    expect(calls.some((c) => c.table === "accidents" && c.op === "update")).toBe(true);
  });

  it("выдуманная вина до базы не доходит", async () => {
    await expect(setAccidentFault("a1", "maybe" as never)).rejects.toMatchObject({
      digest: "invalid_field",
    });
    expect(calls).toEqual([]);
  });

  it("битая подпись не кладёт файл в бакет", async () => {
    await expect(signAccident("a1", "driver", "javascript:alert(1)", "Petru")).rejects.toMatchObject({
      digest: "invalid_signature_image",
    });
    expect(storageCalls).toEqual([]);
  });
});

/**
 * Шаг «Повреждения» обязателен (решение владельца 20.09). Проверяем обе двери,
 * которые он закрывает, и обе — ДО действия: подпись не должна оставить файл в
 * бакете, откуда удаления нет ни у кого, а сборка бланка — сожрать рендер PDF
 * ради отказа в конце.
 */
describe("шаг «Повреждения» закрывает подписи и бланк, пока не закрыт сам", () => {
  const PNG = "data:image/png;base64,QQ==";

  beforeEach(() => {
    hasAccess = true;
    canEdit = true;
    // Шаг «Фото» закрыт — предмет этого блока только «Повреждения».
    photos = 1;
  });

  it("подпись при открытом шаге отказывает словами и не кладёт файл в бакет", async () => {
    await expect(signAccident("a1", "driver", PNG, "Petru")).rejects.toMatchObject({
      digest: "accNeedDamageStep",
    });
    expect(storageCalls).toEqual([]);
  });

  it("с отметкой «своих повреждений нет» подпись проходит проверку шага", async () => {
    noOwnDamageAt = "2026-09-20T09:00:00Z";
    await signAccident("a1", "driver", PNG, "Petru");
    expect(storageCalls).toContain("upload");
  });

  it("бланк при открытом шаге не собирается вовсе", async () => {
    await expect(buildUnfallbericht("a1")).rejects.toMatchObject({
      digest: "accNeedDamageStep",
    });
    expect(buildCalls).toEqual([]);
  });

  it("с привязанным актом бланк доходит до сборки", async () => {
    linkedActs = [{ id: "i1" }];
    await buildUnfallbericht("a1");
    expect(buildCalls).toEqual(["build"]);
  });

  it("отметка «своих повреждений нет» сохраняется и снимается", async () => {
    await setNoOwnDamage("a1", true);
    expect(calls.some((c) => c.table === "accidents" && c.op === "update")).toBe(true);
    calls.length = 0;
    await setNoOwnDamage("a1", false);
    expect(calls.some((c) => c.table === "accidents" && c.op === "update")).toBe(true);
  });
});

/**
 * Шаг «Фото» обязателен ДЛЯ БЛАНКА (решение владельца 26.09, 185): хотя бы один
 * снимок ДТП или отметка «Фото нет» с причиной. Подписи от фото НЕ зависят
 * (решение владельца 26.09): вторая сторона не ждёт, пока снимки догрузятся.
 * Порядок причин бланка — порядок потока: фото раньше повреждений.
 */
describe("шаг «Фото» закрывает только бланк, пока нет ни снимка, ни отметки", () => {
  const PNG = "data:image/png;base64,QQ==";

  beforeEach(() => {
    hasAccess = true;
    canEdit = true;
    // «Повреждения» закрыты — предмет этого блока только «Фото».
    noOwnDamageAt = "2026-09-20T09:00:00Z";
  });

  it("подпись без снимков ПРОХОДИТ — фото держат только бланк", async () => {
    await signAccident("a1", "driver", PNG, "Petru");
    expect(storageCalls).toContain("upload");
    expect(calls.some((c) => c.table === "accident_signatures" && c.op === "insert")).toBe(true);
  });

  it("подпись без снимков и при открытых повреждениях — отказ по повреждениям, не по фото", async () => {
    noOwnDamageAt = null;
    await expect(signAccident("a1", "driver", PNG, "Petru")).rejects.toMatchObject({
      digest: "accNeedDamageStep",
    });
    expect(storageCalls).toEqual([]);
  });

  it("бланк без снимков не собирается вовсе", async () => {
    await expect(buildUnfallbericht("a1")).rejects.toMatchObject({ digest: "accNeedPhotoStep" });
    expect(buildCalls).toEqual([]);
  });

  it("оба шага открыты — причина бланка первая по потоку: фото", async () => {
    noOwnDamageAt = null;
    await expect(buildUnfallbericht("a1")).rejects.toMatchObject({ digest: "accNeedPhotoStep" });
  });

  it("со снимком бланк доходит до сборки", async () => {
    photos = 1;
    await buildUnfallbericht("a1");
    expect(buildCalls).toEqual(["build"]);
  });

  it("с отметкой «Фото нет» бланк доходит до сборки без снимков", async () => {
    noPhotosAt = "2026-09-26T09:00:00Z";
    await buildUnfallbericht("a1");
    expect(buildCalls).toEqual(["build"]);
  });

  it("«Фото нет» без причины — отказ словами, база не тронута", async () => {
    await expect(setAccidentNoPhotos("a1", "   ")).rejects.toMatchObject({ digest: "reason_required" });
    await expect(setAccidentNoPhotos("a1", "x".repeat(501))).rejects.toMatchObject({ digest: "invalid_field" });
    expect(calls).toEqual([]);
  });

  it("«Фото нет» ставится и снимается записью в строку ДТП", async () => {
    await setAccidentNoPhotos("a1", "виновник скрылся");
    expect(calls.some((c) => c.table === "accidents" && c.op === "update")).toBe(true);
    calls.length = 0;
    await clearAccidentNoPhotos("a1");
    expect(calls.some((c) => c.table === "accidents" && c.op === "update")).toBe(true);
  });

  it("чужой путь снимка до базы не доходит", async () => {
    await expect(
      addAccidentPhoto("a1", {
        path: "org-2/incidents/accidents/a1/photos/1-x.jpg",
        kind: null,
        takenLocal: null,
        takenOffset: null,
      }),
    ).rejects.toMatchObject({ digest: "Forbidden" });
    await expect(
      addAccidentPhoto("a1", {
        path: "org-1/incidents/accidents/a2/photos/1-x.jpg",
        kind: null,
        takenLocal: null,
        takenOffset: null,
      }),
    ).rejects.toMatchObject({ digest: "Forbidden" });
    expect(calls).toEqual([]);
  });

  it("свой путь снимка записывается строкой", async () => {
    await addAccidentPhoto("a1", { path: PHOTO_PATH, kind: "scene", takenLocal: null, takenOffset: null });
    expect(calls.some((c) => c.table === "accident_photos" && c.op === "upsert")).toBe(true);
  });
});
