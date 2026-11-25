import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const updateSession = vi.fn();
vi.mock("@/lib/supabase/middleware", () => ({
  updateSession: (r: NextRequest) => updateSession(r),
}));

const { proxy } = await import("./proxy");

function req(path: string) {
  return new NextRequest(new URL(`http://localhost${path}`));
}

describe("proxy", () => {
  beforeEach(() => updateSession.mockReset());

  it("без сессии уводит на /login с next", async () => {
    updateSession.mockResolvedValue({ response: NextResponse.next(), userId: null, authError: false });
    const res = await proxy(req("/fleet"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost/login?next=%2Ffleet");
  });

  it("без сессии query не теряется: уходит внутрь next, а у /login своих параметров нет", async () => {
    updateSession.mockResolvedValue({ response: NextResponse.next(), userId: null, authError: false });
    const res = await proxy(req("/chat?company=abc"));
    expect(res.headers.get("location")).toBe("http://localhost/login?next=%2Fchat%3Fcompany%3Dabc");
  });

  it("с пользователем пропускает и зовёт Auth один раз", async () => {
    updateSession.mockResolvedValue({ response: NextResponse.next(), userId: "u1", authError: false });
    const res = await proxy(req("/fleet"));
    expect(res.status).toBe(200);
    expect(updateSession).toHaveBeenCalledTimes(1);
  });

  it("ошибка Auth (GoTrue 500 под нагрузкой) — пропускает, не выкидывает на /login", async () => {
    updateSession.mockResolvedValue({ response: NextResponse.next(), userId: null, authError: true });
    const res = await proxy(req("/fleet"));
    expect(res.status).toBe(200);
  });

  it("публичный путь отдаёт ответ updateSession без редиректа", async () => {
    updateSession.mockResolvedValue({ response: NextResponse.next(), userId: null, authError: false });
    const res = await proxy(req("/login"));
    expect(res.status).toBe(200);
  });

  it("ссылки из писем открываются без сессии (другое устройство) — без ухода на /login", async () => {
    updateSession.mockResolvedValue({ response: NextResponse.next(), userId: null, authError: false });
    for (const path of ["/auth/callback", "/auth/reset", "/auth/email-change?token_hash=h&type=email_change"]) {
      expect((await proxy(req(path))).status).toBe(200);
    }
  });

  // Языковые адреса лендинга (спек 2026-11-24-site-locale-urls).
  describe("корень сайта и языковые адреса", () => {
    function reqWith(path: string, h: Record<string, string> = {}, init: { method?: string } = {}) {
      return new NextRequest(new URL(`http://localhost${path}`), { headers: h, ...init });
    }

    it("«/» без куки и без языка браузера (поисковик) — 307 на /de, без похода в Auth", async () => {
      const res = await proxy(reqWith("/"));
      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toBe("http://localhost/de");
      expect(res.headers.get("vary")).toBe("Accept-Language, Cookie");
      expect(updateSession).not.toHaveBeenCalled();
    });

    it("«/» ведёт на язык браузера, а кука сильнее браузера", async () => {
      const byBrowser = await proxy(reqWith("/", { "accept-language": "pl-PL,pl;q=0.9,en;q=0.8" }));
      expect(byBrowser.headers.get("location")).toBe("http://localhost/pl");
      const byCookie = await proxy(
        reqWith("/", { "accept-language": "pl-PL,pl;q=0.9", cookie: "kepwise-locale=ru" }),
      );
      expect(byCookie.headers.get("location")).toBe("http://localhost/ru");
      // «Deutsch» в переключателе у человека с русским телефоном: кука de держит немецкий.
      const german = await proxy(reqWith("/", { "accept-language": "ru-RU,ru;q=0.9", cookie: "kepwise-locale=de" }));
      expect(german.headers.get("location")).toBe("http://localhost/de");
    });

    it("«/» сохраняет строку запроса (метки рекламы)", async () => {
      const res = await proxy(reqWith("/?utm_source=softguide", { "accept-language": "ru" }));
      expect(res.headers.get("location")).toBe("http://localhost/ru?utm_source=softguide");
    });

    it("HEAD перенаправляется как GET; POST на «/» — нет", async () => {
      expect((await proxy(reqWith("/", {}, { method: "HEAD" }))).status).toBe(307);
      updateSession.mockResolvedValue({ response: NextResponse.next(), userId: null, authError: false });
      expect((await proxy(reqWith("/", {}, { method: "POST" }))).status).toBe(200);
    });

    it("языковой адрес не перенаправляет никогда — ни по куке, ни по браузеру, без сессии", async () => {
      updateSession.mockResolvedValue({ response: NextResponse.next(), userId: null, authError: false });
      for (const path of ["/de", "/ru", "/ro", "/en", "/tr", "/pl"]) {
        const res = await proxy(reqWith(path, { "accept-language": "de-DE,de;q=0.9", cookie: "kepwise-locale=tr" }));
        expect(res.status, path).toBe(200);
      }
    });

    it("язык адреса уходит в заголовок запроса до updateSession; чужое значение стирается", async () => {
      updateSession.mockResolvedValue({ response: NextResponse.next(), userId: null, authError: false });
      await proxy(reqWith("/ru", { "x-kw-landing-locale": "pl" }));
      expect((updateSession.mock.calls[0][0] as NextRequest).headers.get("x-kw-landing-locale")).toBe("ru");
      updateSession.mockClear();
      await proxy(reqWith("/login", { "x-kw-landing-locale": "pl" }));
      expect((updateSession.mock.calls[0][0] as NextRequest).headers.get("x-kw-landing-locale")).toBeNull();
    });

    // Настоящий контракт Next: заголовок запроса доезжает до layout, только если
    // ответ построен из запроса, в который он уже записан (`NextResponse.next({ request })`
    // в updateSession). Тогда Next кладёт его в ответ как `x-middleware-request-*`
    // и называет в `x-middleware-override-headers`.
    it("ответ, построенный из запроса, несёт язык адреса дальше — к layout", async () => {
      updateSession.mockImplementation(async (r: NextRequest) => ({
        response: NextResponse.next({ request: r }),
        userId: null,
        authError: false,
      }));
      const res = await proxy(reqWith("/tr", { "x-kw-landing-locale": "pl" }));
      expect(res.headers.get("x-middleware-request-x-kw-landing-locale")).toBe("tr");
      expect(res.headers.get("x-middleware-override-headers")?.split(",")).toContain("x-kw-landing-locale");
      // Не языковой адрес: присланный снаружи заголовок до layout не доезжает.
      const other = await proxy(reqWith("/login", { "x-kw-landing-locale": "pl" }));
      expect(other.headers.get("x-middleware-request-x-kw-landing-locale")).toBeNull();
      expect(other.headers.get("x-middleware-override-headers")?.split(",") ?? []).not.toContain("x-kw-landing-locale");
    });

    // Проверка безопасности 25.11: всё ниже — про то, что префикс языкового адреса
    // не открывает ничего лишнего и что редирект с корня нельзя ни подделать, ни закэшировать.
    it("редирект с «/» запрещено хранить: он разный для разных посетителей", async () => {
      const res = await proxy(reqWith("/", { "accept-language": "ru" }));
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    });

    it("мусор в куке языка не становится адресом: редирект всегда на один из шести языков", async () => {
      for (const junk of ["//evil.example", "/\\evil.example", "https://evil.example", "ru/../fleet", "RU", ""]) {
        const res = await proxy(reqWith("/", { cookie: `kepwise-locale=${encodeURIComponent(junk)}` }));
        expect(res.headers.get("location"), junk).toBe("http://localhost/de");
      }
    });

    it("страница темы под языковым адресом открыта без сессии и несёт язык адреса", async () => {
      updateSession.mockResolvedValue({ response: NextResponse.next(), userId: null, authError: false });
      const res = await proxy(reqWith("/pl/fahrzeuguebergabeprotokoll"));
      expect(res.status).toBe(200);
      expect((updateSession.mock.calls[0][0] as NextRequest).headers.get("x-kw-landing-locale")).toBe("pl");
    });

    it("раздел, начинающийся как язык, и приёмы с путём — не публичные", async () => {
      updateSession.mockResolvedValue({ response: NextResponse.next(), userId: null, authError: false });
      // /platform начинается с «/pl», /reports — с «/r…»: граница сегмента обязательна.
      for (const path of ["/platform", "/platform/orgs", "/deXXX", "/de;x", "/de%2Ffleet", "/trucks", "/english"]) {
        const res = await proxy(reqWith(path));
        expect(res.status, path).toBe(307);
        expect(res.headers.get("location"), path).toContain("/login?next=");
      }
    });

    // Путь с точкой уходит ранним выходом (давнее правило «это файл»), сессию там
    // проверяет сама страница. Важно другое: такой адрес не считается языковым —
    // «/de%2F..%2Ffleet» не получает язык сайта и не становится «страницей лендинга».
    it("закодированный слэш с «..» не выдаёт себя за языковой адрес", async () => {
      const res = await proxy(reqWith("/de%2F..%2Ffleet"));
      expect(res.headers.get("x-middleware-request-x-kw-landing-locale")).toBeNull();
      expect(res.headers.get("location")).toBeNull();
    });

    // Адрес с точкой идёт мимо Auth (ранний выход), но рисует тот же layout и ту же 404.
    it("адрес с точкой под языковым адресом тоже получает язык — 404 остаётся на языке сайта", async () => {
      const res = await proxy(reqWith("/de/fahrzeuguebergabeprotokoll."));
      expect(updateSession).not.toHaveBeenCalled();
      expect(res.headers.get("x-middleware-request-x-kw-landing-locale")).toBe("de");
    });

    it("на адресе с точкой вне сайта присланный заголовок языка стирается; обычный запрос идёт как раньше", async () => {
      const spoofed = await proxy(reqWith("/x.y", { "x-kw-landing-locale": "ru" }));
      expect(spoofed.headers.get("x-middleware-request-x-kw-landing-locale")).toBeNull();
      expect(spoofed.headers.get("x-middleware-override-headers")?.split(",") ?? []).not.toContain("x-kw-landing-locale");
      // Без подделки ранний выход ничего не переписывает — как до языковых адресов.
      const plain = await proxy(reqWith("/api/health"));
      expect(plain.headers.get("x-middleware-override-headers")).toBeNull();
      expect(updateSession).not.toHaveBeenCalled();
    });

    it("чужой хост: языковой адрес открыт, страница темы и разделы — 404; на админском хосте «/» ведёт на язык", async () => {
      vi.stubEnv("ADMIN_HOST", "admin.kepwise.de");
      try {
        updateSession.mockResolvedValue({ response: NextResponse.next(), userId: null, authError: false });
        const evil = { host: "evil.example" };
        expect((await proxy(reqWith("/de", evil))).status).toBe(200);
        expect((await proxy(reqWith("/de/eintragung-bundesnetzagentur", evil))).status).toBe(404);
        expect((await proxy(reqWith("/fleet", evil))).status).toBe(404);
        const root = await proxy(reqWith("/", { host: "admin.kepwise.de" }));
        expect(root.status).toBe(307);
        expect(root.headers.get("location")).toBe("http://localhost/de");
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it("неизвестный «язык» и раздел с теми же буквами — не публичные", async () => {
      updateSession.mockResolvedValue({ response: NextResponse.next(), userId: null, authError: false });
      expect((await proxy(reqWith("/xx"))).status).toBe(307);
      expect((await proxy(reqWith("/reports"))).headers.get("location")).toBe("http://localhost/login?next=%2Freports");
      expect((await proxy(reqWith("/RU"))).status).toBe(307);
    });
  });

  it("/auth/email-changeXXX не публичный", async () => {
    updateSession.mockResolvedValue({ response: NextResponse.next(), userId: null, authError: false });
    expect((await proxy(req("/auth/email-changeXXX"))).status).toBe(307);
  });

  it("/loginXXX не публичный", async () => {
    updateSession.mockResolvedValue({ response: NextResponse.next(), userId: null, authError: false });
    const res = await proxy(req("/loginXXX"));
    expect(res.status).toBe(307);
  });

  it("статика и /api минуют updateSession", async () => {
    await proxy(req("/_next/static/x.js"));
    await proxy(req("/api/anything"));
    expect(updateSession).not.toHaveBeenCalled();
  });

  it("короткая ссылка QR /I/<КОД> — 308 на /i/<КОД> без похода в Auth", async () => {
    const res = await proxy(req("/I/7KM2QX9A"));
    expect(res.status).toBe(308);
    expect(res.headers.get("location")).toBe("http://localhost/i/7KM2QX9A");
    expect(updateSession).not.toHaveBeenCalled();
  });

  it("/i/<код> строчной не уводится по кругу: без сессии — на /login с next", async () => {
    updateSession.mockResolvedValue({ response: NextResponse.next(), userId: null, authError: false });
    const res = await proxy(req("/i/7KM2QX9A"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost/login?next=%2Fi%2F7KM2QX9A");
  });
});
