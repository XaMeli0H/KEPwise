import { describe, expect, it } from "vitest";
import { adminUrl, cabinetHref, hostRule, isAdminHost, isClientHost, normalizeHost, requestHost } from "./admin-host";

describe("admin host", () => {
  it("без ADMIN_HOST правило выключено", () => {
    expect(hostRule("kepwise.de", "/platform", null)).toBe("ok");
    expect(hostRule("evil.example", "/fleet", null)).toBe("ok");
    expect(adminUrl("/platform", null)).toBeNull();
    expect(cabinetHref("kepwise.de", null)).toBe("/platform");
  });

  it("клиентский хост: /platform закрыт, остальное открыто", () => {
    expect(hostRule("kepwise.de", "/platform", "admin.kepwise.de")).toBe("platform-elsewhere");
    expect(hostRule("www.kepwise.de", "/platform/stats", "admin.kepwise.de")).toBe("platform-elsewhere");
    expect(hostRule("kepwise.de", "/fleet", "admin.kepwise.de")).toBe("ok");
    // Префикс, а не сегмент: `/platformXYZ` — не кабинет.
    expect(hostRule("kepwise.de", "/platformXYZ", "admin.kepwise.de")).toBe("ok");
  });

  it("админский хост: всё открыто", () => {
    expect(hostRule("admin.kepwise.de", "/platform", "admin.kepwise.de")).toBe("ok");
    expect(hostRule("admin.kepwise.de", "/fleet", "admin.kepwise.de")).toBe("ok");
    expect(hostRule("admin.kepwise.de", "/login", "admin.kepwise.de")).toBe("ok");
  });

  it("чужой хост: только лендинг и юридические", () => {
    expect(hostRule("evil.example", "/fleet", "admin.kepwise.de")).toBe("not-found");
    expect(hostRule("evil.example", "/login", "admin.kepwise.de")).toBe("not-found");
    expect(hostRule("evil.example", "/platform", "admin.kepwise.de")).toBe("not-found");
    expect(hostRule("evil.example", "/", "admin.kepwise.de")).toBe("ok");
    // Языковые версии лендинга — как «/»; их подстраницы на чужом хосте не отдаём.
    for (const path of ["/de", "/ru", "/ro", "/en", "/tr", "/pl"]) {
      expect(hostRule("evil.example", path, "admin.kepwise.de")).toBe("ok");
    }
    expect(hostRule("evil.example", "/xx", "admin.kepwise.de")).toBe("not-found");
    // Подстраницы языкового адреса (страницы тем) чужому хосту не отдаём: открыт только сам лендинг.
    expect(hostRule("evil.example", "/de/eintragung-bundesnetzagentur", "admin.kepwise.de")).toBe("not-found");
    expect(hostRule("evil.example", "/ru/", "admin.kepwise.de")).toBe("not-found");
    expect(hostRule("evil.example", "/datenschutz", "admin.kepwise.de")).toBe("ok");
    expect(hostRule("evil.example", "/legal/avv", "admin.kepwise.de")).toBe("ok");
    expect(hostRule("evil.example", "/icon-192", "admin.kepwise.de")).toBe("ok");
    expect(hostRule("evil.example", "/manifest.webmanifest", "admin.kepwise.de")).toBe("ok");
    expect(hostRule("", "/fleet", "admin.kepwise.de")).toBe("not-found");
  });

  it("превью Vercel и localhost считаются клиентскими", () => {
    expect(hostRule("kepwise-git-x.vercel.app", "/fleet", "admin.kepwise.de")).toBe("ok");
    expect(hostRule("localhost:3100", "/platform", "admin.localhost:3100")).toBe("platform-elsewhere");
    expect(hostRule("127.0.0.1:3000", "/fleet", "admin.localhost:3100")).toBe("ok");
    expect(hostRule("admin.localhost:3100", "/platform", "admin.localhost:3100")).toBe("ok");
    expect(isClientHost("LOCALHOST:3200")).toBe(true);
    expect(isClientHost("evil.vercel.app.example")).toBe(false);
  });

  it("x-forwarded-host важнее host, регистр и порт по умолчанию не мешают", () => {
    expect(requestHost(new Headers({ host: "kepwise.de", "x-forwarded-host": "Admin.KEPwise.de" }))).toBe("admin.kepwise.de");
    expect(requestHost(new Headers({ host: "KEPwise.de:443" }))).toBe("kepwise.de");
    expect(requestHost(new Headers())).toBe("");
    expect(isAdminHost("admin.kepwise.de:443", "admin.kepwise.de")).toBe(true);
    expect(isAdminHost("admin.kepwise.de:80", "admin.kepwise.de")).toBe(true);
    expect(isAdminHost("admin.kepwise.de", null)).toBe(false);
    expect(isAdminHost(null, "admin.kepwise.de")).toBe(false);
  });

  it("другие порты — часть имени, список за прокси режется по первому", () => {
    expect(normalizeHost("admin.localhost:3100")).toBe("admin.localhost:3100");
    expect(isAdminHost("admin.localhost:3200", "admin.localhost:3100")).toBe(false);
    expect(normalizeHost("admin.kepwise.de, proxy.internal")).toBe("admin.kepwise.de");
  });

  it("adminUrl: https для домена, http для localhost", () => {
    expect(adminUrl("/platform", "admin.kepwise.de")).toBe("https://admin.kepwise.de/platform");
    expect(adminUrl("platform/stats", "admin.kepwise.de")).toBe("https://admin.kepwise.de/platform/stats");
    expect(adminUrl("/platform", "admin.localhost:3100")).toBe("http://admin.localhost:3100/platform");
    expect(adminUrl("/platform", "127.0.0.1:3100")).toBe("http://127.0.0.1:3100/platform");
  });

  it("cabinetHref: с админского хоста относительно, с клиентского — абсолютно", () => {
    expect(cabinetHref("admin.kepwise.de", "admin.kepwise.de")).toBe("/platform");
    expect(cabinetHref("kepwise.de", "admin.kepwise.de")).toBe("https://admin.kepwise.de/platform");
    expect(cabinetHref("localhost:3100", "admin.localhost:3100")).toBe("http://admin.localhost:3100/platform");
  });
});
