// Блок «Digitaler Fahrzeugschein» на карточке машины (спек §6.1, `veh-dfz`). Серверный:
// состояние оригинала словами, копии у водителей, данные для двух клиентских частей —
// кнопок оригинала (dfz-original-actions) и списка копий со шторкой WhatsApp (dfz-issue-sheet).
// Показывается только при праве `fleet` на просмотр (страница), кнопки — по `canEditRight`,
// выдача — ещё и не на архивной машине.
import Link from "next/link";
import type { getVehicleDfz } from "@/lib/dfz/read-server";
import { copyLinkExpired, dfzStateText } from "@/lib/dfz/block-text";
import type { DfzWaTemplates } from "@/lib/dfz/wa-text";
import { dfzEventTitle } from "@/lib/fleet/dfz-history";
import { formatDate } from "@/lib/i18n/datetime";
import { LOCALES, t, tFormat, type Locale } from "@/lib/i18n/messages";
import { DfzOriginalActions, DfzScrollIntoView, type DfzHistoryRow } from "./dfz-original-actions";
import { DfzCopies, type DfzCopyRow, type DfzPerson } from "./dfz-issue-sheet";

type Person = { name: string; phone: string; nationality: string | null };

const TONE = {
  muted: "bg-foreground/[0.04]",
  ok: "bg-success/10",
  warning: "bg-warning/15",
  danger: "bg-danger/10",
} as const;

export function VehicleDfzSection({
  vehicleId,
  plate,
  dfz,
  assignedEmployee,
  drivers,
  employeesById,
  today,
  locale,
  canEdit,
  canEditRight,
  isArchived,
  open,
}: {
  orgId: string;
  vehicleId: string;
  plate: string;
  dfz: Awaited<ReturnType<typeof getVehicleDfz>>;
  assignedEmployee: { id: string; name: string } | null;
  /** Кому можно выдать копию: водители фирмы не в архиве. */
  drivers: (Person & { id: string })[];
  /** Имена держателей копий (и архивных) — по id из журнала. */
  employeesById: Record<string, Person>;
  today: string;
  locale: Locale;
  /** Правка соседних блоков: право и машина не в архиве. */
  canEdit: boolean;
  /** Право правки автопарка — кнопки блока и на архивной машине (§6.1). */
  canEditRight: boolean;
  isArchived: boolean;
  /** `?dfz=1` — прокрутить к блоку и открыть выдачу закреплённому без копии. */
  open: boolean;
}) {
  const st = dfzStateText(locale, dfz.row, today);
  const grow = canEditRight && canEdit && !isArchived;
  const person = (id: string): DfzPerson => {
    const p = employeesById[id] ?? drivers.find((d) => d.id === id);
    return { id, name: p?.name || t(locale, "dfzOtherLocationEmployee"), phone: p?.phone ?? "", nationality: p?.nationality ?? null };
  };

  // Последняя неотменённая отметка «без приложения» по человеку — её снимают отменой.
  const waivedEvent = new Map<string, string>();
  for (const e of dfz.events) if (e.kind === "copy_waived" && !e.voided_at && e.employee_id) waivedEvent.set(e.employee_id, e.id);

  const rows: DfzCopyRow[] = dfz.copies.map((c) => ({
    ...person(c.employeeId),
    status: c.status,
    since: c.since,
    sinceText: tFormat(locale, "dfzCopySince", { date: formatDate(c.since, null, locale) }),
    linkExpired: copyLinkExpired(c, today),
    issuedEventId: c.issuedEventId,
    waivedEventId: c.status === "waived" ? (waivedEvent.get(c.employeeId) ?? null) : null,
  }));
  const assignedHasRow = assignedEmployee ? dfz.copies.some((c) => c.employeeId === assignedEmployee.id) : true;
  const assignedNoCopy = assignedEmployee && !assignedHasRow ? { ...person(assignedEmployee.id), name: assignedEmployee.name } : null;

  // Выбор в шторке: водители фирмы; закреплённый — даже если флаг водителя не стоит.
  const pickable: DfzPerson[] = drivers.map((d) => ({ id: d.id, name: d.name, phone: d.phone, nationality: d.nationality }));
  if (assignedNoCopy && !pickable.some((d) => d.id === assignedNoCopy.id)) pickable.unshift(assignedNoCopy);

  const waTemplates = Object.fromEntries(
    LOCALES.map((l) => [l, { withLink: t(l, "dfzWaText"), noLink: t(l, "dfzWaTextNoLink") }]),
  ) as Record<Locale, DfzWaTemplates>;

  const names = (id: string | null) => (id ? person(id).name : "—");
  const history: DfzHistoryRow[] = [...dfz.events].reverse().map((e) => ({
    id: e.id,
    date: formatDate(e.occurred_on, null, locale),
    title: dfzEventTitle(e.kind, names(e.employee_id), (k, p) => (p ? tFormat(locale, k, p) : t(locale, k))),
    detail: [e.void_reason, e.note].filter(Boolean).join(" · "),
    voided: Boolean(e.voided_at),
    // Системные строки (отзыв при удалении оригинала) отменяются вместе с родителем.
    canVoid: !e.voided_at && e.source === "human",
  }));

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      {open && <DfzScrollIntoView />}
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="text-sm font-semibold">{t(locale, "dfzTitle")}</p>
        {/* Список по фирме (§6.4) — на телефоне в «Автопарке» меню «⋯» нет, вход отсюда. */}
        <Link prefetch={false} href="/fleet/dfz" className="text-xs font-medium text-accent">
          {t(locale, "dfzListAll")}
        </Link>
      </div>
      <div className={`space-y-1 rounded-xl p-3 text-sm ${TONE[st.tone]}`}>
        {st.lines.map((line, i) => (
          <p key={i} className={i === 0 ? "font-medium" : "text-muted-foreground"}>
            {line}
          </p>
        ))}
      </div>
      {canEditRight && (
        <DfzOriginalActions
          vehicleId={vehicleId}
          kind={st.kind}
          grow={grow}
          holderNote={dfz.row?.holder_note ?? ""}
          holderDefault={dfz.holderDefault}
          history={history}
        />
      )}
      {(st.kind === "active" || rows.length > 0) && (
        <DfzCopies
          vehicleId={vehicleId}
          plate={plate}
          rows={rows}
          assignedNoCopy={st.kind === "active" ? assignedNoCopy : null}
          assignedId={assignedEmployee?.id ?? null}
          drivers={canEditRight ? pickable : []}
          waTemplates={waTemplates}
          grow={grow && st.kind === "active"}
          clean={canEditRight}
          autoOpen={open}
        />
      )}
    </section>
  );
}
