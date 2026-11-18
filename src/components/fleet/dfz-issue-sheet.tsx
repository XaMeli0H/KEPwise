"use client";

// Копии Digitaler Fahrzeugschein у водителей (спек §6.1): список с кнопками и шторка
// «Выдать копию» / «Отправить ссылку ещё раз» с WhatsApp.
//
// Порядок «сначала запись, потом WhatsApp»: «Отправить в WhatsApp» пишет copy_issued с
// link_sent=true (или отмечает повтор), и только после ответа шторка показывает ссылку
// «Открыть WhatsApp» — второй тап по настоящему <a>. Не window.open после await: iOS
// Safari и нативная оболочка такое окно блокируют, а перехват ссылок оболочки работает
// только по клику на <a> (native-links.tsx). Ссылка i-Kfz идёт только в текст сообщения и
// на сервер не уходит (§13).
import { useState } from "react";
import Link from "next/link";
import {
  confirmDfzCopy,
  issueDfzCopy,
  markDfzLinkResent,
  revokeDfzCopy,
  waiveDfzCopy,
} from "@/lib/actions/dfz";
import type { DfzCopyStatus } from "@/lib/dfz/copies";
import { guessLocale } from "@/lib/dfz/language-guess";
import { dfzWaMessage, dfzWaTarget, type DfzWaTemplates } from "@/lib/dfz/wa-text";
import { useI18n } from "@/lib/i18n/context";
import { localToday } from "@/lib/i18n/local-date";
import { LOCALES, LOCALE_LABELS, type Locale } from "@/lib/i18n/locales";
import { Button } from "@/components/ui/button";
import { FormSheet } from "@/components/ui/form-sheet";
import { Input, Label, Select } from "@/components/ui/input";
import { DfzVoidButton, useDfzRun } from "./dfz-original-actions";

export type DfzPerson = { id: string; name: string; phone: string; nationality: string | null };

export type DfzCopyRow = DfzPerson & {
  status: DfzCopyStatus;
  /** День начала копии (ISO): «Водитель получил» не раньше него. */
  since: string;
  /** «с 05.11.2026» — готово на сервере. */
  sinceText: string;
  /** Ждёт подтверждения дольше суток — ссылка i-Kfz истекла. */
  linkExpired: boolean;
  issuedEventId: string;
  /** У «без приложения» — id события copy_waived: отметку снимают отменой. */
  waivedEventId: string | null;
};

/** Позднейшая из двух ISO-дат. */
const maxIso = (a: string, b: string) => (a > b ? a : b);

const BADGE: Record<DfzCopyStatus, { key: string; cls: string }> = {
  pending: { key: "dfzCopyPending", cls: "bg-warning/15 text-warning" },
  confirmed: { key: "dfzCopyConfirmed", cls: "bg-success/15 text-success" },
  waived: { key: "dfzCopyWaived", cls: "bg-muted text-muted-foreground" },
};

type Sheet = { mode: "issue"; employeeId: string } | { mode: "resend"; row: DfzCopyRow };

export function DfzCopies({
  vehicleId,
  plate,
  rows,
  assignedNoCopy,
  assignedId,
  drivers,
  waTemplates,
  grow,
  clean,
  autoOpen,
}: {
  vehicleId: string;
  plate: string;
  rows: DfzCopyRow[];
  /** Закреплённый водитель без копии (и без отметки «без приложения»). */
  assignedNoCopy: DfzPerson | null;
  assignedId: string | null;
  /** Кому можно выдать: водители фирмы не в архиве. */
  drivers: DfzPerson[];
  waTemplates: Record<Locale, DfzWaTemplates>;
  /** Выдать, повторить ссылку, «без приложения» — не на архивной машине. */
  grow: boolean;
  /** Подтвердить, отозвать, снять отметку — по праву, и на архивной машине тоже. */
  clean: boolean;
  /** `?dfz=1`: шторка выдачи открыта для закреплённого без копии. */
  autoOpen: boolean;
}) {
  const { t, tf } = useI18n();
  // `?dfz=1`: шторка выдачи открыта сразу для закреплённого без копии (портал FormSheet
  // рисуется только после гидратации, так что серверная разметка от этого не меняется).
  const [sheet, setSheet] = useState<Sheet | null>(() =>
    autoOpen && grow && assignedNoCopy ? { mode: "issue", employeeId: assignedNoCopy.id } : null,
  );
  const [revoking, setRevoking] = useState<string | null>(null);
  const confirm = useDfzRun();
  const waive = useDfzRun();

  const holders = new Set(rows.filter((r) => r.status !== "waived").map((r) => r.id));
  const pickable = drivers.filter((d) => !holders.has(d.id));

  return (
    <div className="mt-4">
      <p className="mb-2 text-xs font-semibold text-muted-foreground">{t("dfzCopies")}</p>
      {rows.length === 0 && !assignedNoCopy && <p className="text-sm text-muted-foreground">{t("dfzCopiesNone")}</p>}
      <ul className="space-y-2">
        {rows.map((r) => (
          <li
            key={r.id}
            className={`rounded-xl border p-3 text-sm ${r.linkExpired ? "border-warning/60 bg-warning/10" : "border-border"}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <Link href={`/employees/${r.id}`} prefetch={false} className="font-medium break-words hover:underline">
                  {r.name}
                </Link>
                <p className="text-xs text-muted-foreground">{r.sinceText}</p>
              </div>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${BADGE[r.status].cls}`}>{t(BADGE[r.status].key)}</span>
            </div>
            {r.linkExpired && <p className="mt-1 text-xs text-warning">{t("dfzCopyLinkExpired")}</p>}
            {clean && (
              <div className="mt-2 flex flex-wrap gap-2">
                {r.status === "pending" && (
                  <Button
                    type="button"
                    className="min-h-9 px-3 text-xs"
                    loading={confirm.pending}
                    // Выдана «завтра» (сервер пускает +1 день) — подтверждение тем же днём, а не
                    // «сегодня», которое раньше выдачи и получило бы отказ errDfzBeforeLast.
                    onClick={() => confirm.run(() => confirmDfzCopy({ vehicleId, employeeId: r.id, on: maxIso(localToday(), r.since) }))}
                  >
                    {t("dfzBtnConfirm")}
                  </Button>
                )}
                {r.status === "pending" && grow && r.issuedEventId && (
                  <Button type="button" variant="secondary" className="min-h-9 px-3 text-xs" onClick={() => setSheet({ mode: "resend", row: r })}>
                    {t("dfzBtnResend")}
                  </Button>
                )}
                {r.status !== "waived" && (
                  <Button
                    type="button"
                    variant="ghost"
                    className="min-h-9 px-3 text-xs text-danger"
                    onClick={() => setRevoking((cur) => (cur === r.id ? null : r.id))}
                  >
                    {t("dfzBtnRevoke")}
                  </Button>
                )}
                {r.status === "waived" && r.waivedEventId && <DfzVoidButton eventId={r.waivedEventId} label="✕" ariaLabel={t("dfzBtnVoid")} />}
              </div>
            )}
            {revoking === r.id && (
              <RevokeForm vehicleId={vehicleId} employeeId={r.id} onDone={() => setRevoking(null)} />
            )}
          </li>
        ))}
        {assignedNoCopy && (
          <li className="rounded-xl border border-dashed border-border p-3 text-sm">
            <p className="text-muted-foreground">{tf("dfzAssignedNoCopy", { name: assignedNoCopy.name })}</p>
            {grow && (
              <div className="mt-2 flex flex-wrap gap-2">
                <Button type="button" className="min-h-9 px-3 text-xs" onClick={() => setSheet({ mode: "issue", employeeId: assignedNoCopy.id })}>
                  {t("dfzBtnIssue")}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-9 px-3 text-xs"
                  loading={waive.pending}
                  onClick={() => waive.run(() => waiveDfzCopy({ vehicleId, employeeId: assignedNoCopy.id, on: localToday() }))}
                >
                  {t("dfzBtnWaive")}
                </Button>
              </div>
            )}
          </li>
        )}
      </ul>
      {(confirm.error || waive.error) && <p className="mt-2 text-sm text-danger">{confirm.error || waive.error}</p>}
      {/* Закреплённому без копии кнопка стоит в его строке; в шторке можно выбрать и другого. */}
      {grow && !assignedNoCopy && pickable.length > 0 && (
        <Button
          type="button"
          variant="secondary"
          className="mt-3 w-full sm:w-auto"
          onClick={() => setSheet({ mode: "issue", employeeId: pickable[0].id })}
        >
          {t("dfzBtnIssue")}
        </Button>
      )}
      {/* Выдавать некому — одна строка вместо молчаливо пропавшей кнопки (17.11.2026). `grow`
          значит право правки автопарка, а оно же открывает «Добавить сотрудника» (fleet/hr edit). */}
      {grow && !assignedNoCopy && pickable.length === 0 && (
        <p className="mt-3 text-sm text-muted-foreground">
          {t(drivers.length === 0 ? "dfzIssueNobodyNoEmployees" : "dfzIssueNobodyAllHave")}
          {drivers.length === 0 && (
            <>
              {" "}
              <Link href="/employees/new" prefetch={false} className="font-medium text-accent">
                {t("dfzIssueAddEmployee")}
              </Link>
            </>
          )}
        </p>
      )}
      {sheet && (
        <DfzIssueSheet
          key={sheet.mode === "issue" ? `i-${sheet.employeeId}` : `r-${sheet.row.id}`}
          vehicleId={vehicleId}
          plate={plate}
          sheet={sheet}
          drivers={pickable}
          assignedId={assignedId}
          waTemplates={waTemplates}
          onClose={() => setSheet(null)}
        />
      )}
    </div>
  );
}

export function RevokeForm({ vehicleId, employeeId, onDone }: { vehicleId: string; employeeId: string; onDone: () => void }) {
  const { t } = useI18n();
  const [on, setOn] = useState(() => localToday());
  const [note, setNote] = useState("");
  const { pending, error, run } = useDfzRun();
  const id = `dfz-revoke-${employeeId}`;
  return (
    <div className="mt-3 space-y-2 border-t border-border pt-3">
      <p className="text-xs text-muted-foreground">{t("dfzRevokeHint")}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${id}-on`}>{t("dfzFieldDate")}</Label>
          <Input id={`${id}-on`} type="date" value={on} onChange={(e) => setOn(e.target.value)} required />
        </div>
        <div>
          <Label htmlFor={`${id}-note`}>{t("note")}</Label>
          <Input id={`${id}-note`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
        </div>
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="flex gap-2">
        <Button type="button" variant="secondary" className="flex-1" onClick={onDone} disabled={pending}>
          {t("cancel")}
        </Button>
        <Button
          type="button"
          variant="danger"
          className="flex-1"
          loading={pending}
          disabled={!on}
          onClick={() => run(() => revokeDfzCopy({ vehicleId, employeeId, on, note }), onDone)}
        >
          {t("dfzBtnRevoke")}
        </Button>
      </div>
    </div>
  );
}

export function DfzIssueSheet({
  vehicleId,
  plate,
  sheet,
  drivers,
  assignedId,
  waTemplates,
  onClose,
}: {
  vehicleId: string;
  plate: string;
  sheet: Sheet;
  drivers: DfzPerson[];
  assignedId: string | null;
  waTemplates: Record<Locale, DfzWaTemplates>;
  onClose: () => void;
}) {
  const { t, tf } = useI18n();
  const resend = sheet.mode === "resend";
  const [employeeId, setEmployeeId] = useState(resend ? sheet.row.id : sheet.employeeId);
  const person: DfzPerson | undefined = resend ? sheet.row : drivers.find((d) => d.id === employeeId);
  const [lang, setLang] = useState<Locale>(() => guessLocale(person?.nationality ?? null));
  const [on, setOn] = useState(() => localToday());
  const [reliefUntil, setReliefUntil] = useState("");
  const [link, setLink] = useState("");
  // Адрес wa.me замораживается в момент записи: сообщение уходит то, что человек видел.
  const [sentUrl, setSentUrl] = useState<string | null>(null);
  const { pending, error, run } = useDfzRun();

  const isRelief = !resend && employeeId !== assignedId;
  const text = dfzWaMessage(waTemplates[lang], { name: person?.name ?? "", plate, link });
  const target = dfzWaTarget(person?.phone, text);

  function pick(id: string) {
    setEmployeeId(id);
    const p = drivers.find((d) => d.id === id);
    setLang(guessLocale(p?.nationality ?? null));
  }

  function send(viaWhatsApp: boolean) {
    if (!person) return;
    const url = target.kind === "ok" ? target.url : null;
    if (resend) {
      run(() => markDfzLinkResent({ eventId: sheet.row.issuedEventId }), () => setSentUrl(url));
      return;
    }
    run(
      () =>
        issueDfzCopy({
          vehicleId,
          employeeId: person.id,
          on,
          linkSent: viaWhatsApp,
          reliefUntil: isRelief && reliefUntil ? reliefUntil : null,
        }),
      () => (viaWhatsApp && url ? setSentUrl(url) : onClose()),
    );
  }

  const title = resend ? t("dfzBtnResend") : t("dfzSheetIssueTitle");
  return (
    <FormSheet label={title} onClose={pending ? undefined : onClose}>
      <p className="text-base font-semibold">{title}</p>
      {sentUrl ? (
        <div className="mt-3 space-y-3">
          <p className="text-sm">{t("dfzRecorded")}</p>
          <a
            href={sentUrl}
            target="_blank"
            rel="noopener"
            className="inline-flex min-h-11 w-full items-center justify-center rounded-full bg-accent px-5 py-2 text-sm font-semibold text-accent-foreground"
            // Закрываем после того, как браузер начал переход по ссылке.
            onClick={() => setTimeout(onClose, 0)}
          >
            {t("dfzBtnOpenWa")}
          </a>
          <Button type="button" variant="secondary" className="w-full" onClick={onClose}>
            {t("dfzDone")}
          </Button>
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          {resend ? (
            <p className="text-sm font-medium">{sheet.row.name}</p>
          ) : (
            <div>
              <Label htmlFor="dfz-employee">{t("dfzFieldEmployee")}</Label>
              <Select id="dfz-employee" value={employeeId} onChange={(e) => pick(e.target.value)}>
                {drivers.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            </div>
          )}
          {!resend && (
            <div>
              <Label htmlFor="dfz-issue-on">{t("dfzFieldDate")}</Label>
              <Input id="dfz-issue-on" type="date" value={on} onChange={(e) => setOn(e.target.value)} required />
            </div>
          )}
          {isRelief && (
            <div>
              <Label htmlFor="dfz-relief">{t("dfzFieldReliefUntil")}</Label>
              <Input id="dfz-relief" type="date" value={reliefUntil} min={on} onChange={(e) => setReliefUntil(e.target.value)} />
              <p className="mt-1 text-[11px] text-muted-foreground">{t("dfzFieldReliefHint")}</p>
            </div>
          )}
          <div>
            <Label htmlFor="dfz-link">{t("dfzFieldLink")}</Label>
            <Input
              id="dfz-link"
              value={link}
              onChange={(e) => setLink(e.target.value)}
              inputMode="url"
              autoComplete="off"
              placeholder="https://"
            />
            <p className="mt-1 text-[11px] text-muted-foreground">{t("dfzFieldLinkHint")}</p>
          </div>
          <div>
            <Label htmlFor="dfz-lang">{t("dfzFieldLang")}</Label>
            <Select id="dfz-lang" value={lang} onChange={(e) => setLang(e.target.value as Locale)}>
              {LOCALES.map((l) => (
                <option key={l} value={l}>
                  {LOCALE_LABELS[l]}
                </option>
              ))}
            </Select>
          </div>
          <p className="rounded-xl bg-foreground/[0.05] p-3 text-xs break-words whitespace-pre-wrap">{text}</p>
          <p className={`text-sm ${target.kind === "ok" ? "text-muted-foreground" : "text-warning"}`} role="status">
            {target.kind === "ok"
              ? tf("dfzPhoneParsed", { phone: target.e164 })
              : t(target.kind === "no_phone" ? "dfzNoPhone" : "dfzPhoneUnparsed")}
          </p>
          {error && <p className="text-sm text-danger">{error}</p>}
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button
              type="button"
              className="flex-1"
              loading={pending}
              disabled={target.kind !== "ok" || !person || (!resend && !on)}
              onClick={() => send(true)}
            >
              {t("dfzBtnSendWa")}
            </Button>
            {resend ? (
              <Button type="button" variant="secondary" className="flex-1" onClick={onClose} disabled={pending}>
                {t("cancel")}
              </Button>
            ) : (
              <Button type="button" variant="secondary" className="flex-1" disabled={pending || !person || !on} onClick={() => send(false)}>
                {t("dfzBtnMarkOnly")}
              </Button>
            )}
          </div>
        </div>
      )}
    </FormSheet>
  );
}
