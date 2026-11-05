"use client";

// Передача топливной карты отдельным экраном, как передача авто: выдать,
// забрать, заменить. Раньше форма жила внутри карточки карты — пять карт в
// понедельник утром означали пять заходов в карточки. Теперь один экран с
// реестра: карта → водитель → дата → подпись.
//
// Списки уже отфильтрованы сервером по режиму (fleet/handover/page.tsx —
// тот же принцип): выдать можно только свободную активную карту, забрать —
// только ту, что на руках, заменить — сдаваемую у водителя на свободную.
import { useMemo, useState } from "react";
import { useLeave } from "@/components/layout/use-leave";
import { localToday } from "@/lib/i18n/local-date";
import Link from "next/link";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { addCardHandover, replaceFuelCard } from "@/lib/actions/cards";
import { SignaturePad } from "@/components/fleet/signature-pad";
import { Spinner } from "@/components/ui/spinner";
import type { DriverOption } from "@/lib/cards/query";
import { DateField } from "@/components/ui/date-field";

export type HandoverCardOption = {
  id: string;
  label: string;
  /** Текущий держатель — для возврата и замены. */
  holderId: string | null;
  /**
   * Нижняя граница даты: последняя запись журнала карты или день её переноса в эту локацию
   * (198), что позже. Раньше неё передачу не датируют.
   */
  lastHandoverOn?: string | null;
  /** Локация карты (вид фирмы, 05.11). */
  orgId?: string;
  /** Подпись локации карты — для предупреждения о переносе. */
  place?: string | null;
};

export type CardHandoverMode = "issue" | "return" | "replace";

export function CardHandoverWizard({
  mode,
  cards,
  freeCards,
  drivers,
  preselectedCardId = null,
  noCardsAtAll = false,
  performerName,
}: {
  mode: CardHandoverMode;
  /** Выдача: свободные; возврат и замена: на руках. */
  cards: HandoverCardOption[];
  /** Замена: свободные активные карты, которые получает водитель. */
  freeCards: HandoverCardOption[];
  drivers: DriverOption[];
  preselectedCardId?: string | null;
  /** В реестре нет ни одной карты: не «подходящих нет», а «заведи первую». */
  noCardsAtAll?: boolean;
  /** Кто оформляет — подставляется в имя под второй подписью. */
  performerName: string;
}) {
  const { t, tf, tError } = useI18n();
  const leave = useLeave();
  const [pending, start] = useGuardedSubmit();
  const [cardId, setCardId] = useState(preselectedCardId ?? "");
  const [newCardId, setNewCardId] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [occurredOn, setOccurredOn] = useState(localToday());
  const [signature, setSignature] = useState<string | null>(null);
  // Вторая подпись — кто выдал или принял карту (25.09): без неё передача не уходит.
  const [companySignature, setCompanySignature] = useState<string | null>(null);
  const [companyName, setCompanyName] = useState(performerName);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";
  const selected = useMemo(() => cards.find((c) => c.id === cardId) ?? null, [cards, cardId]);
  // Возврат и замена: водитель — это держатель карты, спрашивать незачем.
  const driverId = mode === "issue" ? employeeId : (selected?.holderId ?? "");
  const driverName = drivers.find((d) => d.id === driverId)?.full_name ?? "";
  // Нижняя граница даты — последняя запись журнала выбранной карты (и новой — при замене).
  const newCard = mode === "replace" ? (freeCards.find((c) => c.id === newCardId) ?? null) : null;
  // Вся фирма (05.11): замена — только в одной локации (функция базы пишет обе строки туда).
  const replaceCards = selected?.orgId ? freeCards.filter((c) => c.orgId === selected.orgId) : freeCards;
  // Водитель другого депо: карта переедет к нему, и выдача — не раньше дня переноса (сегодня).
  const driver = drivers.find((d) => d.id === employeeId) ?? null;
  const movesTo = mode === "issue" && selected?.orgId && driver?.orgId && driver.orgId !== selected.orgId ? driver : null;
  const minDate = [selected?.lastHandoverOn, newCard?.lastHandoverOn, movesTo ? localToday() : null]
    .filter((d): d is string => !!d)
    .reduce<string | undefined>((max, d) => (!max || d > max ? d : max), undefined);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!cardId) return setError(t("fcCardFrom"));
    if (!driverId) return setError(t("fcIssueTo"));
    if (mode === "replace" && !newCardId) return setError(t("fcReplaceNew"));
    if (!companyName.trim()) return setError(t("handoverCompanyNameMissing"));
    if (!signature || !companySignature) return setError(t("errSignaturesRequired"));
    start(async () => {
      const r =
        mode === "replace"
          ? await replaceFuelCard({
              oldCardId: cardId,
              newCardId,
              employeeId: driverId,
              occurredOn,
              signatureDataUrl: signature,
              companySignatureDataUrl: companySignature,
              companySignerName: companyName.trim(),
              note,
            })
          : await addCardHandover({
              cardId,
              action: mode === "issue" ? "issued" : "returned",
              employeeId: driverId,
              occurredOn,
              signatureDataUrl: signature,
              companySignatureDataUrl: companySignature,
              companySignerName: companyName.trim(),
              note,
            });
      if (!r.ok) {
        setError(tError(r.error));
        return;
      }
      // Карта переехала в депо водителя (05.11): реестр скажет это словами — и про метку, если
      // её пришлось снять (в депо такая же уже занята), как после «Перенести в локацию».
      if ("movedTo" in r && r.movedTo) {
        const q = new URLSearchParams({ moved: movesTo?.place ?? "" });
        if ("labelDropped" in r && r.labelDropped) q.set("labelDropped", r.labelDropped);
        leave.returnTo(`/cards/registry?${q}`, { maxSteps: 2 });
        return;
      }
      // Шаг назад туда, откуда открыли мастер (реестр, карточка), а не push: иначе «Назад» из
      // реестра возвращал в подписанный мастер (17.10).
      leave.back("/cards/registry", { refresh: true });
    });
  };

  const title =
    mode === "issue" ? t("fcIssueCard") : mode === "return" ? t("fcReturnCard") : t("fcReplaceCard");

  return (
    <form onSubmit={submit} className="space-y-3">
      <label className="block space-y-1 text-xs text-muted-foreground">
        {mode === "replace" ? t("fcReplaceOld") : t("fcCardFrom")}
        {cards.length === 0 && (
          <span className="block text-sm">
            {noCardsAtAll ? (
              <Link href="/cards/registry?add=1" className="underline">
                {t("fcNoCards")} · {t("fcAdd")}
              </Link>
            ) : (
              t("fcNoCardsForMode")
            )}
          </span>
        )}
        <select
          value={cardId}
          onChange={(e) => {
            setCardId(e.target.value);
            // Новая карта замены — из локации сдаваемой: выбор другой сдаваемой его сбрасывает.
            setNewCardId("");
          }}
          className={field}
          required
          disabled={cards.length === 0}
        >
          <option value="">—</option>
          {cards.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
      </label>

      {mode === "issue" ? (
        <label className="block space-y-1 text-xs text-muted-foreground">
          {t("fcIssueTo")}
          {drivers.length === 0 && <span className="block text-sm">{t("emptyNoDriversHint")}</span>}
          <select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} className={field} required disabled={drivers.length === 0}>
            <option value="">{t("fcIssueTo")}</option>
            {drivers.map((d) => (
              <option key={d.id} value={d.id}>
                {d.full_name}
                {d.place ? ` · ${d.place}` : ""}
              </option>
            ))}
          </select>
          {movesTo && (
            <span role="status" className="block rounded-lg bg-warning/10 px-2 py-1.5 text-xs text-foreground">
              {tf("fcWillMove", { place: movesTo.place ?? "" })}
            </span>
          )}
        </label>
      ) : (
        selected && (
          <p className="text-sm">
            <span className="text-xs text-muted-foreground">{t("driver")}: </span>
            {driverName || "—"}
          </p>
        )
      )}

      {mode === "replace" && (
        <label className="block space-y-1 text-xs text-muted-foreground">
          {t("fcReplaceNew")}
          {replaceCards.length === 0 && <span className="block text-sm">{t("fcNoCardsForMode")}</span>}
          <select value={newCardId} onChange={(e) => setNewCardId(e.target.value)} className={field} required disabled={replaceCards.length === 0}>
            <option value="">—</option>
            {replaceCards.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
      )}

      <label className="block space-y-1 text-xs text-muted-foreground">
        {t("repairDate")}
        <DateField value={occurredOn} min={minDate} max={localToday()} onChange={(e) => setOccurredOn(e.target.value)} className={field} required />
      </label>

      <div className="space-y-1">
        <p className="text-xs text-muted-foreground">{t("dmgStepSignatures")}</p>
        <p className="text-xs text-muted-foreground">{t("fcSignHint")}</p>
        <div className="flex items-center justify-between text-sm">
          <b>
            {t("handoverRoleDriver")}: {driverName || "—"}
          </b>
          {signature && <span className="text-xs font-semibold text-success">✓ {t("dmgSigned")}</span>}
        </div>
        <SignaturePad value={signature} onChange={setSignature} />
        <div className="flex items-center justify-between pt-2 text-sm">
          <b>{t("handoverRoleCompany")}</b>
          {companySignature && <span className="text-xs font-semibold text-success">✓ {t("dmgSigned")}</span>}
        </div>
        <input
          value={companyName}
          onChange={(e) => setCompanyName(e.target.value)}
          aria-label={t("handoverRoleCompany")}
          placeholder={t("handoverCompanyNamePh")}
          className={field}
        />
        <SignaturePad value={companySignature} onChange={setCompanySignature} />
      </div>

      <label className="block space-y-1 text-xs text-muted-foreground">
        {t("note")}
        <input value={note} onChange={(e) => setNote(e.target.value)} className={field} />
      </label>

      {error && <p className="text-sm text-danger">{error}</p>}
      <button
        type="submit"
        disabled={pending || cards.length === 0}
        aria-busy={pending || undefined}
        className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground transition-transform duration-100 active:scale-[0.98] disabled:opacity-50"
      >
        {pending && <Spinner />}
        {title}
      </button>
    </form>
  );
}
