// src/lib/fuel-audit/month-summary-mail-server.ts — письмо владельцам фирмы об итоге месяца
// аудита топлива (спек 2026-11-11): находит получателей, собирает модель, шлёт каждому своё
// письмо и возвращает итог одним словом.
//
// НЕ "use server": зовётся только из действий закрытия и сбора итога, уже прошедших гард права
// на топливо (`requireFuelEdit`), и строго ПОСЛЕ записи события в журнал. Служебный ключ нужен
// тут трижды — список владельцев, их язык и их адрес; все запросы привязаны к ГОЛОВЕ компании
// (`fuelOrgId`). Письмо — каждому владельцу отдельно: общего «кому» нет, чтобы владельцы не
// видели адресов друг друга. Имена людей из итога уходят только в эти письма, в журнал — нет.
//
// Ошибка отправки месяц не ломает: исключение наружу бросает только неудавшееся чтение (его
// ловит вызывающий и превращает в «failed»), а отказ почтовой службы — это `false` в итоге.
//
// PDF — полный отчёт (спек 2026-11-12): к итогу добавлены все замечания с решениями и журнал
// месяца (`month-summary-report-server.ts`). Их сбой письмо не останавливает: PDF уходит без них и
// сам говорит об этом, а строки «Полный отчёт… в PDF» в письме тогда нет.
//
// В публичном демо писем нет (src/lib/demo/guard.ts): у посетителя есть право на топливо, а у
// демо-фирмы — владелец с мёртвым адресом. Демо — «skipped» до любого чтения и до PDF.
import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { isDemoSession } from "@/lib/demo/guard";
import { emailsByUserIds } from "@/lib/auth/user-emails";
import type { OrgSessionContext } from "@/lib/auth/session";
import { fuelMonthSummaryEmail } from "@/lib/email/fuel-month-summary";
import { sendEmail, type EmailAttachment } from "@/lib/email/send";
import { resolveLocale } from "@/lib/i18n/locales";
import type { Locale } from "@/lib/i18n/messages";
import { siteUrl } from "@/lib/site";
import { eventActorName } from "./month";
import { actorNames, type MonthView } from "./month-server";
import { monthLabel } from "./month-label";
import { fuelOrgId } from "./fuel-org";
import { mailOutcome, mailRecipientIds, replacedSummary, REPORT_WAIT_MS, withTimeout, type MailResult } from "./month-summary-mail";
import type { MonthSummarySnapshot } from "./month-summary";
import { loadSummaryScreen } from "./month-summary-server";
import { renderMonthSummaryPdf, summaryPdfFileName } from "./month-summary-pdf";
import { buildSummaryReport, type SummaryReport } from "./month-summary-report";
import { loadSummaryReportInput } from "./month-summary-report-server";
import { getFindings } from "./findings-query";
import { monthDate } from "./month-actions";
import { resolvePeriod } from "./period";

const LOG = "[fuel-month] summary mail:";

/**
 * Письмо владельцам. `ctx.signedAt` — момент записи события (`created_at` записанной строки,
 * как на экране), `ctx.collected` — «итог собран позже» (не настоящее закрытие),
 * `ctx.eventDetails` — `details` записанного события: в нём имя автора, которое поставила база
 * (подпись — тем же правилом, что на экране: команда, иначе имя из события, иначе имя профиля).
 * `attachments` — дополнительные файлы к каждому письму; PDF итога собирается здесь же, один
 * раз на все письма. Сбой чтения — исключение; отказ почты — `false` в итоге, не исключение.
 */
export async function notifyOwners(
  session: OrgSessionContext,
  view: MonthView,
  summary: MonthSummarySnapshot,
  ctx: SummaryMailContext,
  attachments?: EmailAttachment[],
): Promise<MailResult> {
  return (await sendSummaryMail(session, view, summary, ctx, attachments)).outcome;
}

/** Необязательные поля повторной отправки («Отправить ещё раз»); без них письмо — как при закрытии. */
export type SummaryMailContext = {
  note: string;
  signedAt: string;
  collected: boolean;
  eventDetails?: Record<string, unknown> | null;
  /**
   * Кто подписал письмо. Задан — подписывает ОН (имя из команды, затем из `eventDetails`), а имени
   * профиля нажавшего в запасе нет: повторное письмо не должно подписать тот, кто нажал кнопку.
   * Имени нет — письмо печатает «бывший сотрудник», как экран.
   */
  signer?: { actorId: string | null };
  /** События журнала, от которых считается вид письма («Итог месяца» / «Итог обновлён»); по умолчанию — весь журнал вида. */
  eventsBefore?: Parameters<typeof replacedSummary>[0];
  /** На какой момент собраны решения по замечаниям и срок возражения в PDF. */
  asOf?: string;
  /** Полный отчёт обязателен: ждём его без короткого срока, а сбой — исключение, письма нет, короткого PDF нет. */
  fullReportRequired?: boolean;
};

/**
 * Рассылка с подсчётом: `delivered` из `total` писем ушло. Тело — то, что раньше было у
 * `notifyOwners`; нет получателей или демо — `delivered` и `total` нули.
 */
export async function sendSummaryMail(
  session: OrgSessionContext,
  view: MonthView,
  summary: MonthSummarySnapshot,
  ctx: SummaryMailContext,
  attachments?: EmailAttachment[],
): Promise<{ outcome: MailResult; delivered: number; total: number }> {
  const NONE = { outcome: "skipped" as const, delivered: 0, total: 0 };
  if (isDemoSession(session)) {
    console.info(LOG, "skipped: публичное демо, писем нет", view.month);
    return NONE;
  }
  const head = fuelOrgId(session);
  const admin = createAdminClient();

  // Владельцы головной организации — и только они (локации компании сюда не входят).
  const { data: members, error: membersErr } = await admin
    .from("organization_members")
    .select("user_id, is_owner, is_active")
    .eq("organization_id", head)
    .eq("is_owner", true)
    .eq("is_active", true)
    // Порядок стабилен: язык PDF — язык первого владельца, а не случайного.
    .order("created_at")
    .order("user_id")
    .limit(1000);
  if (membersErr) throw new Error(`owners: ${membersErr.message}`);
  const ids = mailRecipientIds(members ?? []);
  if (ids.length === 0) {
    console.info(LOG, "skipped: у фирмы нет активных владельцев", view.month);
    return NONE;
  }

  // Одна волна: адреса, язык, пояс и название фирмы, имя того, кто закрыл.
  const [emails, profiles, org, names] = await Promise.all([
    emailsByUserIds(admin as never, ids),
    admin.from("profiles").select("id, locale").in("id", ids),
    admin.from("organizations").select("name, timezone").eq("id", head).maybeSingle(),
    actorNames(session.organization.id, ctx.signer ? (ctx.signer.actorId ? [ctx.signer.actorId] : []) : [session.userId]),
  ]);
  if (profiles.error) throw new Error(`profiles: ${profiles.error.message}`);
  if (org.error) throw new Error(`organization: ${org.error.message}`);
  const localeOf = new Map((profiles.data ?? []).map((p) => [p.id as string, resolveLocale(p.locale as string | null)]));

  const addressed = ids.flatMap((id) => {
    const to = emails.get(id)?.email?.trim();
    return to ? [{ id, to }] : [];
  });
  if (addressed.length === 0) {
    console.info(LOG, "skipped: ни у одного владельца нет адреса", view.month);
    return NONE;
  }

  // Находки месяца читаются один раз — для итога и для полного отчёта (блоки 8–9 PDF): решения в
  // PDF на тот же момент, что цифры итога. Чтение — промис, который ждут оба: загрузчик итога
  // получает его в своей первой волне, лишнего шага перед ним нет.
  const findingsRead = getFindings(head, resolvePeriod("month", monthDate(view.month)));
  // Полный отчёт необязателен: свой короткий срок, сбой и опоздание — `null` (PDF без блоков 8–9,
  // без строки в письме). Так медленное чтение отчёта задерживает письмо не больше чем на срок.
  // Повторная отправка (`fullReportRequired`) ждёт отчёт без срока: человек ждёт именно письмо.
  const reading = findingsRead.then((findings) => loadSummaryReportInput(session, view, findings)).catch((e) => {
    console.error("[fuel-month] summary report:", e instanceof Error ? e.message : e);
    return null;
  });
  const reportRead = ctx.fullReportRequired
    ? reading
    : withTimeout(reading, REPORT_WAIT_MS, null, () => console.error("[fuel-month] summary report: timeout", view.month));
  // Ошибка общего чтения находок обрабатывается в загрузчике итога; здесь — только чтобы промис
  // не считался «необработанным», пока его ждут.
  findingsRead.catch(() => {});
  // Один справочник людей на экран, письмо и PDF; имена читаются сейчас, в журнал не пишутся.
  const [model, reportInput] = await Promise.all([
    loadSummaryScreen(session, view, {
      summary,
      stamp: {
        note: ctx.note,
        signedBy: ctx.signer
          ? eventActorName({ actor_id: ctx.signer.actorId, details: ctx.eventDetails ?? {} }, names)
          : eventActorName({ actor_id: session.userId, details: ctx.eventDetails ?? {} }, names)
            ?? (session.profile?.full_name?.trim() || null),
        signedAt: ctx.signedAt,
        collected: ctx.collected,
      },
    }, findingsRead),
    reportRead,
  ]);
  let report: SummaryReport | null = null;
  try {
    report = reportInput ? buildSummaryReport({ ...reportInput, people: [...model.people.shown, ...model.people.hidden] }) : null;
  } catch (e) {
    console.error("[fuel-month] summary report:", e instanceof Error ? e.message : e);
  }
  // Повторная отправка без полного отчёта не уходит вовсе: короткого PDF у неё нет.
  if (ctx.fullReportRequired && report === null) throw new Error("full report unavailable");
  // Что заменяет этот итог: события ДО записи (view прочитан до неё).
  const replaces = replacedSummary(ctx.eventsBefore ?? view.input.events);
  const timezone = org.data?.timezone ?? session.organization.timezone;
  const companyName = org.data?.name ?? session.company?.name ?? session.organization.name;
  const url = `${siteUrl}/fuel/audit/${view.month}`;

  // PDF — один файл на всех владельцев, собирается один раз и только когда есть кому слать. Языка
  // фирмы в базе нет, поэтому язык файла — язык первого адресата. Сбой или пустой файл письма не
  // останавливают: уходят без вложения. Время сборки идёт в общий срок `MAIL_WAIT_MS` вызывающего.
  const files = [...(attachments ?? [])];
  const pdfLocale: Locale = localeOf.get(addressed[0].id) ?? "de";
  // Строка письма «Полный отчёт… в PDF» — только когда PDF приложен И блоки 8–9 в нём есть.
  // Полный PDF не собрался — собираем итог без блоков 8–9 (это быстро): вложение не теряем.
  let fullReport = false;
  const render = async (withReport: SummaryReport | null) => {
    const pdf = await renderMonthSummaryPdf({ locale: pdfLocale, timezone, companyName, monthLabel: monthLabel(view.month, pdfLocale), model, report: withReport, ...(ctx.asOf ? { asOf: ctx.asOf } : {}) });
    if (pdf.length === 0) throw new Error("empty pdf");
    return pdf;
  };
  let pdf: Buffer | null = null;
  try {
    pdf = await render(report);
    fullReport = report !== null;
  } catch (e) {
    console.error("[fuel-month] summary pdf:", e instanceof Error ? e.message : e);
    if (ctx.fullReportRequired) throw e instanceof Error ? e : new Error(String(e));
    if (report !== null) {
      try {
        pdf = await render(null);
      } catch (e2) {
        console.error("[fuel-month] summary pdf:", e2 instanceof Error ? e2.message : e2);
      }
    }
  }
  if (pdf) files.push({ filename: summaryPdfFileName(view.month), content: pdf.toString("base64") });

  const results = await Promise.all(
    addressed.map(async ({ id, to }) => {
      try {
        const locale = localeOf.get(id) ?? "de";
        const { subject, html } = fuelMonthSummaryEmail({
          locale, timezone, companyName,
          monthLabel: monthLabel(view.month, locale),
          model, people: model.people.shown, moreCount: model.people.hidden.length,
          url, replaces, fullReport,
        });
        return await sendEmail(to, subject, html, files.length ? files : undefined);
      } catch (e) {
        console.error(LOG, "owner", id, e instanceof Error ? e.message : e);
        return false;
      }
    }),
  );
  const outcome = mailOutcome(results);
  // Исход — строкой в журнале ВСЕГДА, а не только при провале: 12.11.2026 письмо не пришло, и по
  // журналу нельзя было сказать даже, пытались ли его отправить. Причину отказа пишет `sendEmail`.
  const delivered = results.filter(Boolean).length;
  const pdfWord = !pdf ? "без PDF" : fullReport ? "PDF полный" : "PDF без замечаний";
  const log = outcome === "failed" ? console.error : console.info;
  log(LOG, outcome, view.month, `писем ${delivered} из ${results.length}`, pdfWord);
  return { outcome, delivered, total: results.length };
}
