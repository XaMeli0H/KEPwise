// src/lib/marktzugang/reminder-plan.ts — что напомнить сегодня (этап 6, спек
// § 13 и решения § 13.7). Чистая логика: крон считает состояние тем же ядром,
// что и страница, передаёт сюда, получает список напоминаний с ключами;
// отправку, «занять → отправить → записать» и адресатов делает сервер.
import { addDaysIso, daysBetween } from "./dates";
import type { Finding } from "./rules";
import { addWerktage, berlinDate } from "./rules";
import type { RegistrationView, Tracker } from "./trackers";

export type ReminderKind = "doc" | "doc_expired" | "reg_check" | "reg_monthly" | "f5_new" | "f5_due";

export type PlannedReminder = {
  key: string;
  kind: ReminderKind;
  docId?: string;
  docType?: string;
  instanceKey?: string | null;
  expiresOn?: string;
  daysLeft?: number;
  /** Владельцу и админам тоже (решение владельца 29.09: 3 дня и «истёк»). */
  escalate: boolean;
  /** Записать «подавлено», не отправлять (первый прогон, документ моложе порога). */
  suppress: boolean;
  params?: Record<string, string | number>;
};

export type PlanDoc = { id: string; status: string; confirmed_at: string | null };

export type PlanInput = {
  trackers: Tracker[];
  docs: readonly PlanDoc[];
  registration: RegistrationView;
  bnetzaAppliedOn: string | null;
  findings: readonly (Pick<Finding, "rule" | "instanceKey" | "params" | "lists" | "scope"> & { dismissal?: unknown })[];
  /** Ключи, уже записанные как sent/suppressed (повтор не нужен). */
  done: ReadonlySet<string>;
  today: string;
  /** Первый прогон по компании — базовая линия без залпа (п. 2). */
  firstRun: boolean;
  /**
   * Списки, ставшие применимыми впервые (спек Р.7: «Unterlagen Auftraggeber» у
   * фирмы с любым заказчиком). Прогон — их базовая линия: то, что причитается
   * только из-за них, записывается «подавленным» — строки в колокольчике есть,
   * писем о дальних сроках (30/14) нет; срочное (3 дня и меньше) и «истёк» идут как обычно. Что и так шло по другим спискам — как обычно.
   */
  baselineLists?: ReadonlySet<string>;
  /** До какого дня ежемесячное напоминание BNetzA (R-F7). */
  provisionalUntil: string;
  /** Сейчас — для окна склейки F5 (сутки после последней правки). */
  nowMs: number;
};

/** Пороги строки: `warn_days` пункта (30, у справок касс 21), 14 и 3 дня. */
export function thresholdsFor(warnDays: number): number[] {
  return [...new Set([warnDays, 14, 3])].filter((t) => t <= warnDays && t > 0).sort((a, b) => b - a);
}

type DocWindow = { docId: string; docType: string; instanceKey: string | null; expiresOn: string; daysLeft: number; warnDays: number };

/**
 * Ближайший срок каждого действующего документа по всем спискам (одна справка
 * в трёх списках — одно напоминание). «Истёк» — по каждому сроку отдельно:
 * справка может истечь для Auftraggeber (полгода) и ещё действовать для PQ-KEP (год) —
 * это разные события (QA этапа 6).
 */
function docWindows(trackers: Tracker[]): { live: Map<string, DocWindow>; expired: Map<string, DocWindow & { lists: string[] }> } {
  const live = new Map<string, DocWindow>();
  const expired = new Map<string, DocWindow & { lists: string[] }>();
  for (const tr of trackers) {
    for (const item of tr.items) {
      for (const row of item.rows) {
        if (!row.doc || row.expiresOn === null || row.daysLeft === null) continue;
        const w: DocWindow = {
          docId: row.doc.id,
          docType: row.docType,
          instanceKey: row.instanceKey,
          expiresOn: row.expiresOn,
          daysLeft: row.daysLeft,
          warnDays: item.warnDays,
        };
        if (row.state === "expired") {
          const k = `${w.docId}|${w.expiresOn}`;
          const prev = expired.get(k);
          if (prev) {
            if (!prev.lists.includes(tr.list.code)) prev.lists.push(tr.list.code);
          } else expired.set(k, { ...w, lists: [tr.list.code] });
          continue;
        }
        if (row.state !== "ok" && row.state !== "expiring" && row.state !== "problem") continue;
        const prev = live.get(w.docId);
        if (!prev || w.expiresOn < prev.expiresOn) live.set(w.docId, w);
      }
    }
  }
  return { live, expired };
}

export function planReminders(input: PlanInput): PlannedReminder[] {
  const out: PlannedReminder[] = [];
  const { today, done } = input;
  const confirmedOn = new Map(input.docs.map((d) => [d.id, d.confirmed_at ? berlinDate(d.confirmed_at) : null]));
  const { live, expired } = docWindows(input.trackers);
  const baseline = input.baselineLists ?? new Set<string>();
  // Окна без новых списков: что причиталось бы и без них.
  const prior = baseline.size ? docWindows(input.trackers.filter((tr) => !baseline.has(tr.list.code))) : null;
  const onlyFromBaseline = (w: DocWindow, t: number) => {
    if (!prior) return false;
    const p = prior.live.get(w.docId);
    return !(p && p.expiresOn === w.expiresOn && p.daysLeft <= t && thresholdsFor(p.warnDays).includes(t));
  };

  // ── Сроки документов ──
  for (const w of live.values()) {
    if (w.daysLeft < 0) continue;
    const crossed = thresholdsFor(w.warnDays).filter((t) => w.daysLeft <= t);
    if (!crossed.length) continue;
    const latest = Math.min(...crossed);
    const keyOf = (t: number) => `doc:${w.docId}:${w.expiresOn}:${t}`;
    // Пропущенные дни: шлём самый поздний порог, более ранние — «подавлены».
    for (const t of crossed) {
      if (t === latest || done.has(keyOf(t))) continue;
      out.push({ key: keyOf(t), kind: "doc", docId: w.docId, escalate: false, suppress: true });
    }
    if (done.has(keyOf(latest))) continue;
    const crossedOn = addDaysIso(w.expiresOn, -latest);
    const confirmed = confirmedOn.get(w.docId) ?? null;
    // Документ подтвердили уже после порога — это не «напоминание», человек
    // только что им занимался. Первый прогон — базовая линия, кроме срочного.
    const suppress =
      (input.firstRun && latest > 3) ||
      (confirmed !== null && confirmed > crossedOn) ||
      (latest > 3 && onlyFromBaseline(w, latest));
    out.push({
      key: keyOf(latest),
      kind: "doc",
      docId: w.docId,
      docType: w.docType,
      instanceKey: w.instanceKey,
      expiresOn: w.expiresOn,
      daysLeft: w.daysLeft,
      escalate: latest <= 3,
      suppress,
    });
  }
  // «Истёк» — один раз на срок. `expiresOn` — последний действующий день, так
  // что истёкший — с daysLeft −1; до недели назад — догон после выходных и сбоев.
  for (const w of expired.values()) {
    if (w.daysLeft > -1 || w.daysLeft < -7) continue;
    const key = `doc:${w.docId}:${w.expiresOn}:0`;
    if (done.has(key)) continue;
    // Базовая линия списка «истёк» не гасит: срочное идёт как обычно (спек Р.7).
    const suppress = false;
    out.push({
      key,
      kind: "doc_expired",
      docId: w.docId,
      docType: w.docType,
      instanceKey: w.instanceKey,
      expiresOn: w.expiresOn,
      daysLeft: w.daysLeft,
      escalate: true,
      suppress,
      params: { lists: w.lists.join(",") },
    });
  }

  // ── BNetzA: подана > 4 недель без ответа — раз в 14 дней ──
  const reg = input.registration;
  if (reg.status === "submitted" && reg.checkStatus && input.bnetzaAppliedOn) {
    const bucket = Math.floor(daysBetween(input.bnetzaAppliedOn, today) / 14);
    const key = `reg-check:${input.bnetzaAppliedOn}:${bucket}`;
    if (!done.has(key)) out.push({ key, kind: "reg_check", escalate: false, suppress: false, params: { applied: input.bnetzaAppliedOn } });
  }
  // ── Ежемесячно — только не подавшим (решение владельца 29.09) ──
  if ((reg.status === "unknown" || reg.status === "not_submitted" || reg.status === "rejected") && today <= input.provisionalUntil) {
    const key = `reg-monthly:${today.slice(0, 7)}`;
    // Первый прогон — без ежемесячного залпа по всем фирмам в утро выпуска.
    if (!done.has(key)) out.push({ key, kind: "reg_monthly", escalate: false, suppress: input.firstRun, params: { status: reg.status } });
  }

  // ── F5: изменились данные фирмы ──
  for (const f of input.findings) {
    if (f.rule !== "R-F5" || f.scope !== "live" || f.dismissal) continue;
    const date = String(f.params.date ?? "");
    const pqUntil = String(f.params.pqUntil ?? "");
    const newKey = `f5:${f.instanceKey}:new`;
    const lastAt = typeof f.params.lastAt === "string" ? Date.parse(f.params.lastAt) : NaN;
    // «Новое» — когда склейка закрыта: сутки после ПОСЛЕДНЕЙ правки (иначе
    // опечатка, исправленная через 20 ч, уже ушла бы письмом, QA этапа 6).
    const closed = Number.isFinite(lastAt) ? input.nowMs - lastAt >= 24 * 3600 * 1000 : Boolean(date) && date < today;
    if (date && closed && !done.has(newKey)) {
      out.push({ key: newKey, kind: "f5_new", instanceKey: f.instanceKey, escalate: false, suppress: input.firstRun, params: f.params });
    }
    const dueKey = `f5:${f.instanceKey}:due`;
    if (f.lists.includes("PQKEP") && pqUntil && today <= pqUntil && addWerktage(today, 2) >= pqUntil && !done.has(dueKey)) {
      out.push({ key: dueKey, kind: "f5_due", instanceKey: f.instanceKey, escalate: false, suppress: false, params: f.params });
    }
  }
  return out;
}

/** Отметка «базовая линия списка записана» в журнале рассылки (как `baseline` компании). */
export const listBaselineKey = (listCode: string) => `baseline:list:${listCode}`;

/**
 * Базовые линии договорных списков (спек Р.7) — без новой колонки: отметка
 * `baseline:list:<код>` в том же журнале рассылки, что и `baseline` компании.
 *
 * - `write` — отметки, которых ещё нет у применимых договорных списков;
 * - `lists` — какие из них для фирмы НОВЫЕ: прогон по ним — базовая линия.
 *
 * Правило одно для любого заказчика: нет отметки — первый применимый прогон
 * базовый. Не новый только первый прогон компании (у него своя базовая линия).
 * Фирмам, у которых список был и до 270 (прежний единственный заказчик), отметку поставила сама
 * миграция 270 — для них письма идут как прежде.
 */
export function listBaselines(args: {
  trackers: readonly Pick<Tracker, "list">[];
  known: ReadonlySet<string>;
  firstRun: boolean;
}): { write: string[]; lists: Set<string> } {
  const write: string[] = [];
  const lists = new Set<string>();
  for (const tr of args.trackers) {
    if (!tr.list.client_code) continue;
    const key = listBaselineKey(tr.list.code);
    if (args.known.has(key) || write.includes(key)) continue;
    write.push(key);
    if (!args.firstRun) lists.add(tr.list.code);
  }
  return { write, lists };
}

/** Будний день и 07 ч по Берлину (крон стоит в двух расписаниях UTC — лето и зима). */
export function isSendHour(now: Date): boolean {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", weekday: "short", hour12: false }).formatToParts(now);
  const hour = parts.find((p) => p.type === "hour")?.value;
  const weekday = parts.find((p) => p.type === "weekday")?.value;
  return hour === "07" && weekday !== "Sat" && weekday !== "Sun";
}
