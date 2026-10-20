// Письмо владельцу о жалобе на сообщение чата (274, спек § 7).
import { describe, expect, it } from "vitest";
import { chatReportEmail } from "./chat-report";

const base = {
  companyName: "Spedition Müller",
  createdAt: "2026-10-20T22:30:00.000Z",
  timezone: "Europe/Berlin",
  reason: "threat" as const,
  comment: "Угрожает <после смены>",
  snapshot: "А".repeat(600),
  reporter: { name: "Иван Петров", email: "ivan@firma.de" },
  author: { name: "Пётр Сидоров", email: "petr@firma.de" },
  cabinetUrl: "https://admin.kepwise.de/platform#chat-reports",
};

describe("chatReportEmail", () => {
  it("тема — с названием фирмы", () => {
    expect(chatReportEmail(base).subject).toContain("Spedition Müller");
  });

  it("html: причина, комментарий (экранирован), первые 500 знаков, обе почты, ссылка", () => {
    const { html } = chatReportEmail(base);
    expect(html).toContain("Угроза");
    expect(html).toContain("Угрожает &lt;после смены&gt;");
    expect(html).toContain("А".repeat(500));
    expect(html).not.toContain("А".repeat(501));
    expect(html).toContain("ivan@firma.de");
    expect(html).toContain("petr@firma.de");
    expect(html).toContain("Иван Петров");
    expect(html).toContain("Пётр Сидоров");
    expect(html).toContain('href="https://admin.kepwise.de/platform#chat-reports"');
  });

  it("дата — в поясе фирмы (22:30 UTC = 00:30 по Берлину следующего дня)", () => {
    expect(chatReportEmail(base).html).toContain("21.10.2026, 00:30");
  });

  it("без комментария, снимка и автора — прочерки, а не «null»", () => {
    const { html } = chatReportEmail({ ...base, comment: null, snapshot: null, author: { name: null, email: null } });
    expect(html).not.toContain("null");
    expect(html).not.toContain("undefined");
  });
});
