import { describe, expect, it } from "vitest";
import {
  asciiFileName,
  contentDisposition,
  exportFileName,
  fileCompanyLabel,
  fileCompanyPart,
  fileDate,
  storageDownloadName,
} from "./file-name";
import type { SessionContext } from "@/types/database";

describe("exportFileName", () => {
  it("табличная выгрузка: Что – Фирма – Дата", () => {
    expect(
      exportFileName({ what: "Mitarbeiter", company: "Sigma Spedition GmbH · Depot Köln", date: "2026-10-02", ext: "xlsx" }),
    ).toBe("Mitarbeiter – Sigma Spedition GmbH · Depot Köln – 02.10.2026.xlsx");
  });

  it("документ о человеке: Что – Предмет – Фирма – Дата", () => {
    expect(
      exportFileName({ what: "Personalfragebogen", subject: "Müller Anna", company: "Sigma Spedition GmbH", date: "2026-10-02", ext: "pdf" }),
    ).toBe("Personalfragebogen – Müller Anna – Sigma Spedition GmbH – 02.10.2026.pdf");
  });

  it("undated: части даты нет", () => {
    expect(exportFileName({ what: "X", company: "C", undated: true, ext: "pdf" })).toBe("X – C.pdf");
    // пустое расширение — без точки в конце
    expect(exportFileName({ what: "X", company: "C", date: "2019-05-12", ext: "" })).toBe("X – C – 12.05.2019");
  });

  it("период — две даты через тире, один день — одна дата", () => {
    expect(
      exportFileName({ what: "Tankungen", company: "Meier", period: { from: "2026-09-01", to: "2026-09-15" }, ext: "csv" }),
    ).toBe("Tankungen – Meier – 01.09.2026–15.09.2026.csv");
    expect(
      exportFileName({ what: "Tankungen", company: "Meier", period: { from: "2026-09-01", to: "2026-09-01" }, ext: "csv" }),
    ).toBe("Tankungen – Meier – 01.09.2026.csv");
  });

  it("метка вместо даты: KW у Tourenplanung", () => {
    expect(exportFileName({ what: "Tourenplanung", company: "Meier", label: "KW 40 2026", ext: "xlsx" })).toBe(
      "Tourenplanung – Meier – KW 40 2026.xlsx",
    );
  });

  it("слэш и запрещённые знаки в предмете и фирме не ломают путь", () => {
    expect(
      exportFileName({ what: "Fahrzeugakte", subject: 'B/"K" 12', company: "Müller/Schmidt: Nord?", date: "2026-10-02", ext: "pdf" }),
    ).toBe("Fahrzeugakte – B-K 12 – Müller-Schmidt Nord – 02.10.2026.pdf");
  });

  it("апостроф и кириллица остаются в имени", () => {
    expect(exportFileName({ what: "Сотрудники", company: "O'Brien Логистика", date: "2026-10-02", ext: "xlsx" })).toBe(
      "Сотрудники – O'Brien Логистика – 02.10.2026.xlsx",
    );
  });

  it("пустая фирма — KEPwise", () => {
    expect(exportFileName({ what: "Mitarbeiter", company: "  ", date: "2026-10-02", ext: "xlsx" })).toBe(
      "Mitarbeiter – KEPwise – 02.10.2026.xlsx",
    );
  });
});

describe("fileCompanyPart", () => {
  it("80 знаков режутся до 60 кодовых точек без хвостового пробела и точки", () => {
    const long = "Internationale Speditions und Logistik Gesellschaft Nord West Ost Süd mbH & Co KG";
    expect(Array.from(long).length).toBeGreaterThan(80);
    const part = fileCompanyPart(long);
    expect(Array.from(part).length).toBeLessThanOrEqual(60);
    expect(part).toBe("Internationale Speditions und Logistik Gesellschaft Nord Wes");
    // Срез пришёлся на «. » — хвост убран.
    expect(fileCompanyPart(`${"A".repeat(58)}. Bremen`)).toBe("A".repeat(58));
  });

  it("эмодзи не рвётся пополам на границе", () => {
    const name = `${"A".repeat(59)}🚚🚚`;
    expect(fileCompanyPart(name)).toBe(`${"A".repeat(59)}🚚`);
  });

  it("одни запрещённые знаки — KEPwise", () => {
    expect(fileCompanyPart('***"?')).toBe("KEPwise");
  });
});

describe("fileDate", () => {
  it("ISO → ДД.ММ.ГГГГ", () => {
    expect(fileDate("2026-10-02")).toBe("02.10.2026");
    expect(fileDate("2026-10-02T23:10:00Z")).toBe("02.10.2026");
  });
});

describe("asciiFileName", () => {
  it("умлауты по-немецки, тире и точка-разделитель — дефис", () => {
    expect(asciiFileName("Mitarbeiter – Sigma Spedition GmbH · Depot Köln – 02.10.2026.xlsx")).toBe(
      "Mitarbeiter - Sigma Spedition GmbH - Depot Koeln - 02.10.2026.xlsx",
    );
  });

  it("диакритика ro/tr/pl снимается", () => {
    expect(asciiFileName("Ștefan Wałęsa Yıldız Çelik.pdf")).toBe("Stefan Walesa Yildiz Celik.pdf");
  });

  it("кириллица транслитерируется с заглавными", () => {
    expect(asciiFileName("Сотрудники – ООО Жуков и Щукин.xlsx")).toBe("Sotrudniki - OOO Zhukov i Shchukin.xlsx");
  });

  it("ничего узнаваемого — KEPwise с тем же расширением", () => {
    expect(asciiFileName("物流.csv")).toBe("KEPwise.csv");
  });
});

describe("storageDownloadName", () => {
  it("только A–Z, цифры, точка, подчёркивание и дефис", () => {
    expect(storageDownloadName("Fahrzeugakte – K-AB 123 – Sigma Spedition GmbH · Köln – 02.10.2026.pdf")).toBe(
      "Fahrzeugakte_K-AB_123_Sigma_Spedition_GmbH_Koeln_02.10.2026.pdf",
    );
    expect(storageDownloadName("O'Brien (Nord).pdf")).toBe("OBrien_Nord.pdf");
  });
});

describe("contentDisposition", () => {
  it("ASCII-замена и UTF-8 по RFC 5987, апостроф и скобки закодированы", () => {
    expect(contentDisposition("O'Brien (Köln) – 02.10.2026.xlsx")).toBe(
      `attachment; filename="O'Brien (Koeln) - 02.10.2026.xlsx"; filename*=UTF-8''O%27Brien%20%28K%C3%B6ln%29%20%E2%80%93%2002.10.2026.xlsx`,
    );
  });

  it("inline — тот же файл, но открыть во вкладке, а не скачать (02.11)", () => {
    expect(contentDisposition("a.pdf", { inline: true })).toBe(`inline; filename="a.pdf"; filename*=UTF-8''a.pdf`);
  });

  it("звёздочка кодируется", () => {
    expect(contentDisposition("a*b.csv")).toContain("filename*=UTF-8''a%2Ab.csv");
  });

  it("кириллическое имя проходит через new Response без ошибки", () => {
    const name = exportFileName({ what: "Сотрудники", company: "Логистика", date: "2026-10-02", ext: "xlsx" });
    const res = new Response("x", { headers: { "Content-Disposition": contentDisposition(name) } });
    const header = res.headers.get("content-disposition") ?? "";
    expect(header).toContain('filename="Sotrudniki - Logistika - 02.10.2026.xlsx"');
    expect(decodeURIComponent(header.split("UTF-8''")[1])).toBe(name);
  });
});

describe("fileCompanyLabel", () => {
  const org = (o: Partial<{ name: string; parent_id: string | null; location_name: string | null }>) =>
    ({ name: "Sigma Spedition GmbH", parent_id: null, location_name: null, ...o }) as SessionContext["organization"];
  const company = { name: "Sigma Spedition GmbH" } as SessionContext["company"];
  const two = [{}, {}] as SessionContext["depots"];

  it("без локаций — только компания", () => {
    expect(fileCompanyLabel({ company, organization: org({}), depots: [] })).toBe("Sigma Spedition GmbH");
  });

  it("в депо — «Компания · Депо»", () => {
    expect(
      fileCompanyLabel({ company, organization: org({ name: "Depot Köln", parent_id: "head" }), depots: two }),
    ).toBe("Sigma Spedition GmbH · Depot Köln");
  });

  it("основная локация со своим именем — приписка, только если локаций больше одной", () => {
    expect(fileCompanyLabel({ company, organization: org({ location_name: "Berlin" }), depots: two })).toBe(
      "Sigma Spedition GmbH · Berlin",
    );
    expect(fileCompanyLabel({ company, organization: org({ location_name: "Berlin" }), depots: [] })).toBe(
      "Sigma Spedition GmbH",
    );
  });

  describe("«Все локации» — подпись по депо в файле, а не по режиму (07.10)", () => {
    const all = { all: true, eligible: true, orgIds: ["h", "s"], access: {} } as SessionContext["scope"];
    const depots = [
      { id: "h", name: "Berlin", isHead: true },
      { id: "s", name: "Depot Süd", isHead: false },
    ] as SessionContext["depots"];
    const head = { ...org({ location_name: "Berlin" }), id: "h" } as SessionContext["organization"];
    const sued = { ...org({ name: "Depot Süd", parent_id: "h" }), id: "s" } as SessionContext["organization"];

    it("в файле несколько депо — только компания, не скрытая активная", () => {
      expect(fileCompanyLabel({ company, organization: sued, depots, scope: all }, ["h", "s"])).toBe("Sigma Spedition GmbH");
      expect(fileCompanyLabel({ company, organization: head, depots, scope: all }, ["h", "s"])).toBe("Sigma Spedition GmbH");
    });

    it("данные на всю фирму (топливо, досье) — только компания", () => {
      expect(fileCompanyLabel({ company, organization: sued, depots, scope: all }, "company")).toBe("Sigma Spedition GmbH");
    });

    it("маршрут без общего режима (старая вкладка) — файл по активной, с её подписью", () => {
      expect(fileCompanyLabel({ company, organization: sued, depots, scope: all })).toBe("Sigma Spedition GmbH · Depot Süd");
      expect(fileCompanyLabel({ company, organization: head, depots, scope: all })).toBe("Sigma Spedition GmbH · Berlin");
    });

    it("в файле одно депо, и оно не активное — подпись этого депо", () => {
      expect(fileCompanyLabel({ company, organization: head, depots, scope: all }, ["s"])).toBe("Sigma Spedition GmbH · Depot Süd");
      expect(fileCompanyLabel({ company, organization: sued, depots, scope: all }, ["s"])).toBe("Sigma Spedition GmbH · Depot Süd");
    });

    it("в обычном режиме список депо не влияет", () => {
      const normal = { all: false, eligible: true } as SessionContext["scope"];
      expect(fileCompanyLabel({ company, organization: sued, depots, scope: normal }, ["h", "s"])).toBe(
        "Sigma Spedition GmbH · Depot Süd",
      );
      expect(fileCompanyLabel({ company, organization: sued, depots, scope: normal }, "company")).toBe(
        "Sigma Spedition GmbH · Depot Süd",
      );
    });
  });

  it("без компании в сессии — имя организации", () => {
    expect(fileCompanyLabel({ company: null, organization: org({ name: "Meier" }) })).toBe("Meier");
  });
});
