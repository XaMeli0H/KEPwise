import { describe, it, expect } from "vitest";
import type { Reminder } from "@/lib/reminders/query";
import { groupReminders, hiddenByRights, rosterGroups, serviceGroup, type AttentionRights } from "./attention";

const mech: AttentionRights = { health: false, compliance: false, vacationCarry: false, fleet: true, inspection: false, insurance: false };
const hr: AttentionRights = { health: true, compliance: false, vacationCarry: false, fleet: false, inspection: false, insurance: false };
const rem = (category: string, key: string, href: string, severity: "red" | "yellow" = "yellow") =>
  ({ key, category, title: "T", detail: "", href, severity, actionRequired: true }) as Reminder;

describe("groupReminders", () => {
  it("механик: нет больничных, инструктажей, полисов", () => {
    const g = groupReminders(
      [
        rem("sick_note", "sick-note-1", "/employees/a?leave=1#x"),
        rem("briefing", "brief-1", "/compliance-management/briefings"),
        rem("insurance", "policy-end-1", "/insurance/1"),
      ],
      mech,
      "employees",
      "ru",
    );
    expect(g).toEqual([]);
  });

  // Решение владельца 11.10: срок дальше месяца в карточку автопарка ещё не выходит.
  it("автопарк: срок дальше 30 дней не показан, ближний, просроченный и без даты — остаются", () => {
    const doc = (id: string, date?: string) => ({ ...rem("document", `vdoc-${id}`, `/fleet/${id}`), ...(date ? { detailDate: date } : {}) }) as Reminder;
    const g = groupReminders(
      [doc("far", "2026-11-12"), doc("edge", "2026-11-10"), doc("soon", "2026-10-25"), doc("late", "2026-09-21"), doc("nodate")],
      mech,
      "fleet",
      "ru",
      "2026-10-11",
    );
    expect(g).toHaveLength(1);
    expect(g[0].items.map((i) => i.href)).toEqual(["/fleet/edge", "/fleet/soon", "/fleet/late", "/fleet/nodate"]);
    expect(g[0].count).toBe(4);
  });
  it("автопарк: все сроки дальше месяца — группы нет вовсе; без даты «сегодня» лента целиком", () => {
    const far = { ...rem("insurance", "policy-end-1", "/insurance/1"), detailDate: "2026-12-01" } as Reminder;
    const rights = { ...mech, insurance: true };
    expect(groupReminders([far], rights, "fleet", "ru", "2026-10-11")).toEqual([]);
    expect(groupReminders([far], rights, "fleet", "ru")).toHaveLength(1);
  });
  it("автопарк: «учёт» и «прочий документ» горизонт не трогает — их нет на шкале сроков", () => {
    const far = (id: string, detailKey: string) => ({ ...rem("document", `vdoc-${id}`, `/fleet/${id}`), detailDate: "2026-12-01", detailKey }) as Reminder;
    const g = groupReminders([far("acc", "vdocAccounting"), far("oth", "otherDoc"), far("hu", "vdocTuvHu")], mech, "fleet", "ru", "2026-10-11");
    expect(g[0].items.map((i) => i.href)).toEqual(["/fleet/acc", "/fleet/oth"]);
  });

  it("сотрудники: горизонт не действует", () => {
    const sick = { ...rem("sick_note", "sick-note-1", "/employees/a"), detailDate: "2026-12-01" } as Reminder;
    expect(groupReminders([sick], hr, "employees", "ru", "2026-10-11")).toHaveLength(1);
  });

  it("огнетушитель — отдельная группа от обхода", () => {
    const g = groupReminders(
      [rem("inspection", "inspection-v1", "/inspection/v1"), rem("inspection", "fx-v1-2026-11", "/inspection/v1")],
      mech,
      "fleet",
      "ru",
    );
    expect(g.map((x) => x.id).sort()).toEqual(["extinguisher", "inspection"]);
  });

  it("count — разные объекты, не строки", () => {
    const g = groupReminders(
      [rem("document", "vdoc-1", "/fleet/v1"), rem("document", "vdoc-2", "/fleet/v1"), rem("document", "vdoc-3", "/fleet/v2")],
      mech,
      "fleet",
      "ru",
    );
    expect(g[0]).toMatchObject({ id: "vehicleDocs", count: 2 });
  });

  it("документы машины — номер без марки и короткие «вид дата» через «;»", () => {
    const doc = (key: string, href: string, detailKey: string, detailDate: string, severity: "red" | "yellow" = "yellow") =>
      ({ ...rem("document", key, href, severity), title: "KW BL 43 · Mercedes-Benz Sprinter", detailKey, detailDate }) as Reminder;
    const g = groupReminders(
      [
        doc("vdoc-1", "/fleet/v1", "vdocTuvHu", "2026-09-15", "red"),
        doc("vdoc-2", "/fleet/v1", "vdocWarranty", "2026-10-30"),
        doc("vdoc-3", "/fleet/v2", "vdocMaintenancePackage", "2026-11-02"),
      ],
      mech,
      "fleet",
      "ru",
    );
    expect(g[0]).toMatchObject({ id: "vehicleDocs", count: 2, severity: "red" });
    expect(g[0].items[0]).toEqual({ label: "KW BL 43", href: "/fleet/v1", note: "HU/TÜV 15.09; Гарантия 30.10" });
    expect(g[0].items[1].note).toBe("Пакет ТО 02.11");
  });

  it("сводная «нет Zulassung» — своей группой без имён", () => {
    const g = groupReminders([rem("document", "vdoc-missing-reg", "/fleet")], mech, "fleet", "ru");
    expect(g[0].id).toBe("missingReg");
    expect(g[0].summary).toBeTruthy();
    // заголовок — просто подпись: /fleet не отбирает машины без Zulassung
    expect(g[0].href).toBeUndefined();
  });

  it("сводная из одной строки — число этой строки (одна локация не меняется)", () => {
    const g = groupReminders([{ ...rem("document", "vdoc-missing-reg", "/fleet"), detail: "3" }], mech, "fleet", "ru");
    expect(g[0]).toMatchObject({ id: "missingReg", count: 3, summary: "У 3 машин нет Zulassung" });
    const vac: AttentionRights = { ...hr, vacationCarry: true };
    const v = groupReminders(
      [{ ...rem("vacation", "vacation-balance-missing", "/employees/e1"), title: "", titleKey: "remVacationBalanceMissing", titleParams: { count: 1 } }],
      vac,
      "employees",
      "ru",
    );
    expect(v[0]).toMatchObject({ id: "vacationCarry", count: 1, href: "/employees/e1", summary: "Отпуск: неизвестен перенос — сотрудников: 1" });
  });

  it("сводная из нескольких строк (депо) — сумма, а не число первой", () => {
    const g = groupReminders(
      [
        { ...rem("document", "vdoc-missing-reg", "/fleet"), detail: "2" },
        { ...rem("document", "vdoc-missing-reg", "/fleet"), detail: "5" },
      ],
      mech,
      "fleet",
      "ru",
    );
    expect(g[0]).toMatchObject({ id: "missingReg", count: 7, summary: "У 7 машин нет Zulassung" });
    const vac: AttentionRights = { ...hr, vacationCarry: true };
    const row = (count: number, href: string) => ({
      ...rem("vacation", "vacation-balance-missing", href),
      title: "",
      titleKey: "remVacationBalanceMissing",
      titleParams: { count },
    });
    const v = groupReminders([row(1, "/employees/e1"), row(3, "/employees")], vac, "employees", "ru");
    // Ссылки строк разные (карточка одного и список) — заголовок ведёт в раздел.
    expect(v[0]).toMatchObject({ count: 4, href: "/employees", summary: "Отпуск: неизвестен перенос — сотрудников: 4" });
  });

  it("инструктажи из двух депо — различные темы по всем строкам", () => {
    const comp: AttentionRights = { ...hr, health: false, compliance: true };
    const g = groupReminders(
      [
        rem("briefing", "briefing-annual-overdue", "/compliance-management/briefings", "red"),
        rem("briefing", "briefing-annual-overdue", "/compliance-management/briefings", "red"),
        rem("briefing", "briefing-gdpr-never", "/compliance-management/briefings"),
      ],
      comp,
      "employees",
      "ru",
    );
    expect(g[0]).toMatchObject({ id: "briefing", count: 2, summary: "тем: 2" });
  });

  it("инструктажи — одна сводная строка: число тем, без имён и тем", () => {
    const comp: AttentionRights = { ...hr, health: false, compliance: true };
    const g = groupReminders(
      [
        rem("briefing", "briefing-annual-overdue", "/compliance-management/briefings", "red"),
        rem("briefing", "briefing-annual-due-soon", "/compliance-management/briefings"),
        rem("briefing", "briefing-gdpr-never", "/compliance-management/briefings"),
        rem("briefing", "briefing-agg-due-soon", "/compliance-management/briefings"),
      ],
      comp,
      "employees",
      "ru",
    );
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({
      id: "briefing",
      severity: "red",
      count: 3,
      items: [],
      summary: "тем: 3",
      label: "Инструктажи: срок вышел или скоро",
      href: "/compliance-management/briefings",
    });
  });

  it("красные выше жёлтых", () => {
    const g = groupReminders(
      [rem("task", "task-1", "/fleet/v1"), rem("inspection", "inspection-v2", "/inspection/v2", "red")],
      mech,
      "fleet",
      "ru",
    );
    expect(g[0].severity).toBe("red");
  });

  it("больничный: ссылки на одного человека с разными ?leave считаются одним", () => {
    const g = groupReminders(
      [rem("sick_note", "sick-note-1", "/employees/a?leave=1#l1"), rem("sick_note", "sick-note-2", "/employees/a?leave=2#l2")],
      hr,
      "employees",
      "ru",
    );
    expect(g[0]).toMatchObject({ id: "sickNote", count: 1 });
  });

  it("больничный без скана: имя и «с даты», без повтора названия группы", () => {
    // Заголовок ленты «Нет больничного листа — Jens, с 29.09.2026» под группой
    // «Нет скана больничного (1)» повторял её название (прогон 05.10).
    const sick = {
      ...rem("sick_note", "sick-note-1", "/employees/a?leave=1#l1"),
      title: "",
      titleKey: "remSickCertMissing",
      titleParams: { name: "Jens Wolter" },
      titleDate: "2026-09-29",
    } as Reminder;
    const g = groupReminders([sick], hr, "employees", "ru");
    expect(g[0].items).toEqual([{ label: "Jens Wolter", href: "/employees/a?leave=1#l1", note: "с 29.09" }]);
  });

  it("обход, огнетушитель, повреждения, полисы — номер без марки, как у документов", () => {
    // «KW BL 43 · Mercedes-Benz Sprinter — Полис истекает · 29.09.2026» растягивал
    // строку полисов на восемь строк карточки (прогон 05.10).
    const all: AttentionRights = { ...mech, inspection: true, insurance: true };
    const v = (category: string, key: string) => ({ ...rem(category, key, `/x/${key}`), title: "KW BL 43 · Mercedes-Benz Sprinter" }) as Reminder;
    const g = groupReminders(
      [v("inspection", "inspection-v1"), v("inspection", "fx-v1-2026-11"), v("damage", "damage-1"), v("insurance", "policy-end-1")],
      all,
      "fleet",
      "ru",
    );
    expect(g.map((x) => [x.id, x.items[0].label]).sort()).toEqual([
      ["damage", "KW BL 43"],
      ["extinguisher", "KW BL 43"],
      ["inspection", "KW BL 43"],
      ["policies", "KW BL 43"],
    ]);
    // Полис фирмы без машины — вид полиса целиком.
    const company = { ...rem("insurance", "policy-notice-2", "/insurance/2"), title: "Betriebshaftpflicht" } as Reminder;
    expect(groupReminders([company], all, "fleet", "ru")[0].items[0].label).toBe("Betriebshaftpflicht");
  });

  it("нет права на раздел автопарка — группы автопарка нет совсем", () => {
    const g = groupReminders([rem("task", "task-1", "/fleet/v1")], hr, "fleet", "ru");
    expect(g).toEqual([]);
  });

  it("гарантия/пакет и прочие vdoc не смешиваются с vdoc-missing-reg", () => {
    const g = groupReminders([rem("document", "vdoc-x", "/fleet/v1"), rem("document", "vdoc-missing-reg", "/fleet")], mech, "fleet", "ru");
    expect(g.map((x) => x.id).sort()).toEqual(["missingReg", "vehicleDocs"]);
  });
});

describe("rosterGroups", () => {
  it("документы и онбординг — подписи телефона, ссылка на карточку", () => {
    const g = rosterGroups({ docList: [{ id: "a", full_name: "A" }], obList: [] }, "ru");
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ id: "empDocs", count: 1 });
    expect(g[0].items[0]).toEqual({ label: "A", href: "/employees/a" });
  });

  it("обе группы закреплены (карточка не прячет их под «Ещё N»); группы движка — нет", () => {
    const g = rosterGroups({ docList: [{ id: "a", full_name: "A" }], obList: [{ id: "b", full_name: "B" }] }, "ru");
    expect(g.map((x) => [x.id, x.pinned])).toEqual([
      ["empDocs", true],
      ["onboarding", true],
    ]);
    const e = groupReminders([rem("task", "task-1", "/fleet/v1")], mech, "fleet", "ru");
    expect(e[0].pinned).toBeUndefined();
  });
});

describe("serviceGroup", () => {
  it("ТО: до 2000 км, просрочка красная и первой", () => {
    const g = serviceGroup(
      [
        { id: "a", plate: "A-1", kmLeft: 1500 },
        { id: "b", plate: "B-2", kmLeft: -300 },
        { id: "c", plate: "C-3", kmLeft: 2001 },
      ],
      "ru",
    );
    expect(g).toMatchObject({ id: "service", severity: "red", count: 2 });
    expect(g!.items.map((i) => i.label)).toEqual(["B-2", "A-1"]);
    expect(g!.items[0].href).toBe("/fleet/b");
    expect(g!.href).toBe("/fleet?stage=service");
  });
  it("красный при остатке ≤ 500 км (как стадия карточки), выше — жёлтый", () => {
    expect(serviceGroup([{ id: "a", plate: "A", kmLeft: 500 }], "ru")?.severity).toBe("red");
    expect(serviceGroup([{ id: "a", plate: "A", kmLeft: 200 }], "ru")?.severity).toBe("red");
    expect(serviceGroup([{ id: "a", plate: "A", kmLeft: 501 }], "ru")?.severity).toBe("yellow");
    const g = serviceGroup([{ id: "a", plate: "A", kmLeft: 300 }], "ru")!;
    expect(g.items[0].note).not.toMatch(/просроч/i);
  });
  it("никого — группы нет", () => {
    expect(serviceGroup([{ id: "a", plate: "A", kmLeft: 5000 }], "ru")).toBeNull();
  });
});

describe("hiddenByRights — что прячут права", () => {
  const all: AttentionRights = { health: true, compliance: true, vacationCarry: true, fleet: true, inspection: true, insurance: true };

  it("всё есть — ничего не скрыто ни в одном разделе", () => {
    expect(hiddenByRights(all, "employees", "ru")).toEqual([]);
    expect(hiddenByRights(all, "fleet", "ru")).toEqual([]);
  });

  it("кадровик без инструктажей и переноса: «сканы больничных» не в списке, остальные — да", () => {
    expect(hiddenByRights(hr, "employees", "ru")).toEqual(["инструктажи", "перенос отпуска"]);
  });

  it("механик (только автопарк): повреждения и полисы", () => {
    expect(hiddenByRights(mech, "fleet", "ru")).toEqual(["повреждения", "полисы"]);
  });

  it("провайдер (без больничных, остальное по байпасу): «сканы больничных»", () => {
    expect(hiddenByRights({ ...all, health: false }, "employees", "ru")).toEqual(["сканы больничных"]);
  });

  it("один «Автопарк» в «Сотрудниках»: скрыта группа СКАНОВ — сами больничные он видит в неделе и графике", () => {
    expect(hiddenByRights(mech, "employees", "ru")).toEqual(["сканы больничных", "инструктажи", "перенос отпуска"]);
    expect(hiddenByRights(mech, "employees", "de")[0]).toBe("Krankenschein-Scans");
  });
});
