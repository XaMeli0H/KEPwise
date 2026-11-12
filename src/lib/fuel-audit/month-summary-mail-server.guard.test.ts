import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * Письмо владельцам об итоге месяца — по исходнику. Этому файлу служебный клиент можно (список
 * владельцев, язык, адрес), но только после гарда действия и только по ГОЛОВЕ компании; у
 * month-summary-server.ts правило обратное, там служебного клиента нет совсем.
 */
const src = readFileSync("src/lib/fuel-audit/month-summary-mail-server.ts", "utf8");
const pure = readFileSync("src/lib/fuel-audit/month-summary-mail.ts", "utf8");

describe("письмо владельцам: граница", () => {
  it("server-only, не server action, без select(\"*\")", () => {
    const code = src.split("\n").filter((l) => l.trim() && !l.trim().startsWith("//"));
    expect(code[0]).toBe('import "server-only";');
    expect(src).not.toMatch(/^["']use server["']/m);
    expect(src).not.toContain('select("*")');
    expect(src).not.toMatch(/\.(insert|update|upsert|delete|rpc)\(/);
  });

  it("чистая часть без служебного клиента и без server-only", () => {
    expect(pure).not.toContain("createAdminClient");
    expect(pure).not.toContain('import "server-only"');
  });

  it("владельцы — только активные владельцы ГОЛОВЫ, адрес пустой — пропуск", () => {
    expect(src).toContain("const head = fuelOrgId(session)");
    const chain = src.slice(src.indexOf('.from("organization_members")'), src.indexOf(".limit(1000)"));
    expect(chain).toContain('.eq("organization_id", head)');
    expect(chain).toContain('.eq("is_owner", true)');
    expect(chain).toContain('.eq("is_active", true)');
    expect(src.match(/\.from\("organization_members"\)/g)?.length).toBe(1);
    expect(src).toContain("mailRecipientIds(members ?? [])");
    // Организация — по id головы; профили — по id найденных владельцев.
    expect(src).toContain('.from("organizations").select("name, timezone").eq("id", head)');
    expect(src).toContain('.from("profiles").select("id, locale").in("id", ids)');
    // Пустой адрес не доходит до отправки.
    expect(src).toContain("emails.get(id)?.email?.trim()");
    expect(src).toContain("return to ? [{ id, to }] : []");
  });

  it("таблицы — ровно три, других запросов нет", () => {
    expect([...src.matchAll(/\.from\("([a-z_]+)"\)/g)].map((m) => m[1])).toEqual(["organization_members", "profiles", "organizations"]);
  });

  it("каждому владельцу отдельное письмо, без общего списка «кому»", () => {
    expect(src.match(/sendEmail\(/g)?.length).toBe(1);
    expect(src).toContain("sendEmail(to, subject, html, files.length ? files : undefined)");
    expect(src).toContain("addressed.map(async ({ id, to }) =>");
    expect(src).not.toMatch(/sendEmail\(\s*(ids|addressed|emails)/);
  });

  it("язык — профиль получателя, пояс — головы; одна модель на всех; сбой письма не бросает", () => {
    expect(src).toContain("resolveLocale(p.locale");
    expect(src).toContain("localeOf.get(id)");
    expect(src).toContain("org.data?.timezone");
    expect(src.match(/loadSummaryScreen\(/g)?.length).toBe(1);
    expect(src).toContain("replacedSummary(ctx.eventsBefore ?? view.input.events)");
    expect(src).toContain("return (await sendSummaryMail(session, view, summary, ctx, attachments)).outcome;");
    expect(src).toContain("mailOutcome(results)");
    expect(src).toContain("return false;"); // исключение у одного владельца = «не ушло», остальным письма идут
  });

  it("PDF: один раз, после проверки адресатов, сбой — в лог и письмо без вложения, без второго таймаута", () => {
    expect(src.match(/renderMonthSummaryPdf\(/g)?.length).toBe(1);
    // Нет адресатов — return раньше, до сборки PDF.
    expect(src.indexOf("renderMonthSummaryPdf(")).toBeGreaterThan(src.indexOf("ни у одного владельца нет адреса"));
    // Один файл на все письма: сборка вне `addressed.map`.
    expect(src.indexOf("renderMonthSummaryPdf(")).toBeLessThan(src.indexOf("addressed.map(async"));
    expect(src).toContain("localeOf.get(addressed[0].id)");
    expect(src).toContain('console.error("[fuel-month] summary pdf:"');
    expect(src).toContain("summaryPdfFileName(view.month)");
    expect(src).toContain('pdf.toString("base64")');
    // Срок письма (`MAIL_WAIT_MS`) держит действие; здесь свой срок есть только у необязательного
    // полного отчёта (блоки 8–9), сборка PDF его не получает.
    expect(src).not.toMatch(/setTimeout|MAIL_WAIT_MS[,)]/);
    expect(src.match(/withTimeout\(/g)?.length).toBe(1);
    const bounded = src.slice(src.indexOf("withTimeout("), src.indexOf("REPORT_WAIT_MS,", src.indexOf("withTimeout(")));
    expect(bounded).toContain("withTimeout(reading, ");
    expect(bounded).not.toContain("renderMonthSummaryPdf");
    expect(src).toContain("loadSummaryReportInput(session, view, findings)");
  });
});
