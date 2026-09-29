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
 * справка может истечь для GLS (полгода) и ещё действовать для PQ-KEP (год) —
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
    const suppress = (input.firstRun && latest > 3) || (confirmed !== null && confirmed > crossedOn);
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
    out.push({
      key,
      kind: "doc_expired",
      docId: w.docId,
      docType: w.docType,
      instanceKey: w.instanceKey,
      expiresOn: w.expiresOn,
      daysLeft: w.daysLeft,
      escalate: true,
      suppress: false,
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

/** Будний день и 07 ч по Берлину (крон стоит в двух расписаниях UTC — лето и зима). */
export function isSendHour(now: Date): boolean {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", weekday: "short", hour12: false }).formatToParts(now);
  const hour = parts.find((p) => p.type === "hour")?.value;
  const weekday = parts.find((p) => p.type === "weekday")?.value;
  return hour === "07" && weekday !== "Sat" && weekday !== "Sun";
}
