"use client";

// Форма требования GLS (спек «Экраны → Форма»): новая, «Внести вручную» у ожидаемого и правка.
// 1. посылки → автопроверка по жалобам (LinkNotice); 2. бумага GLS; 3. дата поступления →
// срок поиска до сохранения; 4. тур и водитель (из жалобы, иначе по плану, иначе вручную);
// 5. файлы бумаг с типом. Подписи enum — `t(`uhb…_${x}`)`: клиент не тянет словарь целиком
// (labels.ts импортирует messages), полноту ключей держит labels.test. Сборка входа и тексты подсказок — в `lib/warenschaden/form.ts`.
//
// Правка: ожидаемое — блок бумаги скрыт (бумагу вносят «Бумага пришла» в карточке);
// закрытое «Потеряно» — сумма и водитель под замком (`warenschaden_split_locked`). Смена
// посылки заново спрашивает связь; жалоба в другом депо сохранить не даёт (п. 3, 4).
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useLeave } from "@/components/layout/use-leave";
import { localToday } from "@/lib/i18n/local-date";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { formatDate } from "@/lib/i18n/datetime";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { DateField } from "@/components/ui/date-field";
import { FileField } from "@/components/ui/file-field";
import {
  addWarenschaden,
  deleteWarenschaden,
  previewSearchDue,
  previewWarenschadenDriver,
  previewWarenschadenLink,
  updateWarenschaden,
  type WarenschadenLinkPreview,
} from "@/lib/actions/warenschaden";
import { uploadWarenschadenFiles } from "@/lib/warenschaden/upload";
import { WARENSCHADEN_FILE_KINDS, WARENSCHADEN_KINDS } from "@/lib/warenschaden/status";
import {
  emptyClaimForm,
  formToInput,
  formToPatch,
  parseDecimal,
  type ClaimFormState,
} from "@/lib/warenschaden/form";
import { sortComplaintPeople, tourSuggestions } from "@/lib/complaints/form";
import type { ComplaintPerson, ComplaintTour } from "@/lib/complaints/people-server";
import type { DriverResolution } from "@/lib/complaints/driver-resolve";
import type { WarenschadenClaim, WarenschadenFileKind } from "@/types/database";
import { DriverBlock } from "@/components/complaints/driver-block";
import { ParcelsField } from "@/components/complaints/parcels-field";
import { SuggestInput } from "@/components/complaints/suggest-input";
import { LinkNotice } from "./link-notice";

const DEBOUNCE_MS = 400;
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

/** Ответ сервера с задержкой и без гонок: устаревший ответ не перезаписывает новый. */
function useDebounced<T>(key: string, enabled: boolean, run: () => Promise<T>, apply: (v: T | null) => void) {
  const seq = useRef(0);
  const runRef = useRef(run);
  const applyRef = useRef(apply);
  useEffect(() => {
    runRef.current = run;
    applyRef.current = apply;
  });
  useEffect(() => {
    const my = ++seq.current;
    if (!enabled) {
      applyRef.current(null);
      return;
    }
    const timer = setTimeout(() => {
      runRef.current()
        .then((v) => {
          if (seq.current === my) applyRef.current(v);
        })
        .catch(() => {
          if (seq.current === my) applyRef.current(null);
        });
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [key, enabled]);
}

type Picked = { file: File; kind: WarenschadenFileKind };

function stateOf(claim: WarenschadenClaim | undefined, extras: string[], today: string, fromExpected: boolean): ClaimFormState {
  const base = emptyClaimForm(today);
  if (!claim) return base;
  return {
    ...base,
    parcel: claim.parcel_number,
    extras,
    // У ожидаемого бумаги нет: дата поступления — сегодня, поля бумаги пусты.
    receivedOn: fromExpected ? today : (claim.received_on ?? today),
    kind: claim.kind ?? "lost",
    amount: claim.amount_eur === null ? "" : String(claim.amount_eur),
    glsClaimNo: claim.gls_claim_no ?? "",
    letterDate: claim.letter_date ?? "",
    aplDate: claim.apl_date ?? "",
    weight: claim.weight_kg === null ? "" : String(claim.weight_kg),
    deliveryAddress: claim.delivery_address,
    invoiceNote: claim.invoice_note,
    addressee: claim.addressee,
    creditorNo: claim.creditor_no,
    depotCode: claim.depot_code,
    tourNo: claim.gls_tour_no,
    driverId: claim.driver_id ?? "",
    driverSource: claim.driver_source,
  };
}

export function ClaimForm({
  orgId,
  tours,
  people: initialPeople,
  peopleOn,
  timeZone,
  canSetState,
  mode,
  claim,
  extraParcels = [],
  driverName = "",
}: {
  orgId: string;
  tours: ComplaintTour[];
  people: ComplaintPerson[];
  peopleOn: string;
  timeZone: string;
  canSetState: boolean;
  /** new — новая бумага; expected — «Внести вручную» у ожидаемого; edit — правка. */
  mode: "new" | "expected" | "edit";
  claim?: WarenschadenClaim;
  extraParcels?: string[];
  driverName?: string;
}) {
  const { t, tf, tError, locale } = useI18n();
  const leave = useLeave();
  const [pending, start] = useGuardedSubmit();
  const { confirm, dialog } = useConfirm();
  const editing = mode === "edit" && Boolean(claim);
  // Бумаги ещё нет (ожидаемое или «ohne Folgen» без бумаги): её вносят из карточки, а не правкой —
  // иначе дата поступления «сегодня» молча дала бы срок поиска закрытому требованию.
  const paper = !(editing && !claim?.received_on);
  const splitLocked = editing && claim?.status === "lost";

  const [initial] = useState(() => stateOf(claim, extraParcels, localToday(), mode === "expected"));
  const [s, setS] = useState<ClaimFormState>(initial);
  const patch = (p: Partial<ClaimFormState>) => setS((cur) => ({ ...cur, ...p }));
  // Новая бумага вносится руками с листа — блок открыт; правка — открыт, если бумагу уже вносили.
  const [paperOpen, setPaperOpen] = useState(!editing || Boolean(claim?.gls_claim_no || claim?.amount_eur !== null));
  const [picked, setPicked] = useState<Picked[]>([]);
  const uploaded = useRef<{ picked: Picked[]; paths: string[] } | null>(null);
  // Выбор человека не перезаписывается подстановкой из жалобы и плана. Сохранённый «вручную» — тоже.
  const [manual, setManual] = useState(editing || claim?.driver_source === "manual");
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [existsId, setExistsId] = useState<string | null>(null);

  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm text-foreground";
  const label = "block space-y-1 text-xs text-muted-foreground";
  const tourList = useMemo(() => tourSuggestions(tours), [tours]);
  const people = useMemo(() => sortComplaintPeople(initialPeople, locale), [initialPeople, locale]);

  // 1. Автопроверка по жалобам. Правка — только когда посылки или крестик поменяли (п. 4).
  const parcelList = [s.parcel, ...s.extras].map((p) => p.replace(/\s/g, "")).filter(Boolean);
  const linkKey = `${parcelList.join(",")}|${s.kind}`;
  const [initialLinkKey] = useState(linkKey);
  const askLink = parcelList.length > 0 && (!editing || linkKey !== initialLinkKey);
  const [link, setLink] = useState<WarenschadenLinkPreview | null>(null);
  const [linkFor, setLinkFor] = useState<string | null>(null);
  const linkChecking = askLink && linkFor !== linkKey;
  useDebounced(
    `link|${linkKey}`,
    askLink,
    () => previewWarenschadenLink({ parcelNumbers: parcelList, kind: s.kind }),
    (r) => {
      setLinkFor(linkKey);
      setLink(r);
      // Водитель и тур из жалобы — только у новой бумаги и пока человек не выбрал сам.
      if (!r?.complaint || editing) return;
      const c = r.complaint;
      setS((cur) => ({
        ...cur,
        tourNo: cur.tourNo.trim() ? cur.tourNo : c.gls_tour_no,
        ...(!manual && c.driver_id ? { driverId: c.driver_id, driverSource: "complaint" as const } : {}),
      }));
    },
  );
  const otherDepot = askLink && link?.tone === "other_depot";

  // 4. Водитель по плану: жалобы с водителем нет, тур назван (дата доставки — из жалобы).
  const tourNumbers = s.tourNo.trim() ? [s.tourNo.trim()] : [];
  const complaintDriver = link?.complaint?.driver_id ?? null;
  const driverKey = [tourNumbers.join(","), s.receivedOn, link?.complaint?.delivered_at ?? ""].join("|");
  const [initialDriverKey] = useState(driverKey);
  const askDriver =
    !splitLocked &&
    !complaintDriver &&
    tourNumbers.length > 0 &&
    isDate(s.receivedOn) &&
    (!editing || driverKey !== initialDriverKey);
  const [resolution, setResolution] = useState<DriverResolution | null>(null);
  const [resolvedFor, setResolvedFor] = useState<string | null>(null);
  const resolving = askDriver && resolvedFor !== driverKey;
  useDebounced(
    `driver|${driverKey}`,
    askDriver,
    () =>
      previewWarenschadenDriver({
        deliveredAt: link?.complaint?.delivered_at ?? null,
        receivedOn: s.receivedOn,
        tourNumbers,
      }),
    (r) => {
      setResolvedFor(driverKey);
      setResolution(r);
      if (!r || manual || editing) return;
      setS((cur) => ({ ...cur, driverId: r.driverId ?? "", driverSource: r.driverId ? "plan" : null }));
    },
  );

  // 3. Срок поиска: тем же расчётом, что при записи. Правка без смены даты — сохранённый срок.
  const showDue = paper && (!editing || claim?.status === "open");
  const keepSavedDue = editing && s.receivedOn === claim?.received_on;
  const [due, setDue] = useState<{ dueAt: string; stateMissing: boolean } | null>(null);
  useDebounced(`due|${s.receivedOn}`, showDue && !keepSavedDue && isDate(s.receivedOn), () => previewSearchDue(s.receivedOn), setDue);
  const dueAt = keepSavedDue ? (claim?.search_due_at ?? null) : (due?.dueAt ?? null);

  const pickDriver = (id: string) => {
    // «—» снимает ручной выбор: подстановка из жалобы или плана снова может сработать.
    setManual(Boolean(id));
    patch({ driverId: id, driverSource: id ? "manual" : null });
  };

  const amount = parseDecimal(s.amount);
  const weight = parseDecimal(s.weight);
  const amountBad = amount !== null && Number.isNaN(amount);
  const weightBad = weight !== null && Number.isNaN(weight);
  const blocked = otherDepot || linkChecking || resolving;

  const uploadPicked = async (): Promise<{ path: string; kind: WarenschadenFileKind }[]> => {
    if (!picked.length) return [];
    if (!uploaded.current || uploaded.current.picked !== picked) {
      uploaded.current = { picked, paths: await uploadWarenschadenFiles(orgId, picked.map((p) => p.file)) };
    }
    const paths = uploaded.current.paths;
    return picked.map((p, i) => ({ path: paths[i], kind: p.kind }));
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!s.parcel.trim() || (paper && !isDate(s.receivedOn)) || amountBad || weightBad || blocked) return;
    setError(null);
    setExistsId(null);
    start(async () => {
      try {
        const files = await uploadPicked();
        const state = { ...s, files };
        if (editing && claim) {
          await updateWarenschaden(formToPatch(claim.id, state, { paper, splitLocked }));
          // Правка — экран поверх карточки: шаг назад к ней.
          leave.back(`/warenschaden/${claim.id}`, { refresh: true });
        } else if (mode === "expected" && claim) {
          const { id } = await addWarenschaden(formToInput(state), claim.id);
          // Открыта из карточки ожидаемого: возвращаемся в неё же, уже с бумагой.
          leave.back(`/warenschaden/${id}`, { refresh: true });
        } else {
          const { id } = await addWarenschaden(formToInput(state));
          // Новая бумага — карточка вместо формы: «Назад» с неё не открывает форму снова.
          leave.to(`/warenschaden/${id}`);
        }
      } catch (err) {
        const code = errorCode(err) ?? "";
        if (code.startsWith("warenschaden_exists:")) setExistsId(code.slice("warenschaden_exists:".length));
        setError(tError(code));
      }
    });
  };

  // Удаление насовсем вместе с файлами — только после подтверждения.
  const remove = async () => {
    if (!claim) return;
    if (!(await confirm(t("uhbDeleteConfirm"), t("uhbDelete")))) return;
    setError(null);
    start(async () => {
      try {
        await deleteWarenschaden(claim.id);
        // Требования больше нет: правка открыта с карточки — через неё сразу к списку.
        leave.returnTo("/warenschaden", { unknown: "backTo" });
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  const existingFiles = claim?.source_file_paths ?? [];
  const lockedHint = splitLocked ? <p className="text-xs text-muted-foreground">{t("errWarenschadenSplitLocked")}</p> : null;

  return (
    <form onSubmit={submit} className="space-y-4 rounded-2xl bg-card p-4 shadow-sm">
      {/* 1. Посылки → автопроверка */}
      <ParcelsField
        main={s.parcel}
        extras={s.extras}
        onMain={(v) => patch({ parcel: v })}
        onExtras={(v) => patch({ extras: v })}
        field={field}
        label={label}
      />
      {askLink && <LinkNotice link={linkFor === linkKey ? link : null} checking={linkChecking} />}

      {/* 2. Бумага GLS */}
      {paper ? (
        <details
          open={paperOpen}
          onToggle={(e) => setPaperOpen((e.currentTarget as HTMLDetailsElement).open)}
          className="group rounded-xl border border-border p-3"
        >
          <summary className="cursor-pointer list-none text-sm font-medium">
            <span className="inline-block transition-transform group-open:rotate-90">›</span> {t("uhbFormPaper")}
          </summary>
          <div className="mt-3 space-y-3">
            <label className={label}>
              {t("uhbClaimNo")}
              <input type="text" value={s.glsClaimNo} onChange={(e) => patch({ glsClaimNo: e.target.value })} className={field} />
            </label>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className={label}>
                {t("uhbLetterDate")}
                <DateField value={s.letterDate} onChange={(e) => patch({ letterDate: e.target.value })} className={field} />
              </label>
              <label className={label}>
                {t("uhbAplDate")}
                <DateField value={s.aplDate} onChange={(e) => patch({ aplDate: e.target.value })} className={field} />
              </label>
            </div>
            <fieldset className="space-y-2">
              <legend className="mb-1 text-xs text-muted-foreground">{t("uhbKindOnPaper")}</legend>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {WARENSCHADEN_KINDS.map((k) => (
                  <label key={k} className="flex min-h-11 items-center gap-2 rounded-xl border border-border px-3 text-sm">
                    <input type="radio" name="uhb-kind" checked={s.kind === k} onChange={() => patch({ kind: k })} />
                    {t(`uhbKind_${k}`)}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="grid grid-cols-2 gap-3">
              <label className={label}>
                {t("uhbAmount")}, €
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0"
                  value={s.amount}
                  onChange={(e) => patch({ amount: e.target.value })}
                  disabled={splitLocked}
                  aria-invalid={touched && amountBad}
                  className={`${field} disabled:opacity-60`}
                />
              </label>
              <label className={label}>
                {t("uhbWeight")}
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0"
                  value={s.weight}
                  onChange={(e) => patch({ weight: e.target.value })}
                  aria-invalid={touched && weightBad}
                  className={field}
                />
              </label>
            </div>
            {lockedHint}
            {touched && (amountBad || weightBad) && <p className="text-xs text-danger">{t("errAmountInvalid")}</p>}
            <label className={label}>
              {t("uhbDeliveryAddress")}
              <textarea
                value={s.deliveryAddress}
                onChange={(e) => patch({ deliveryAddress: e.target.value })}
                rows={2}
                className="w-full rounded-xl border border-border bg-card p-3 text-sm text-foreground"
              />
            </label>
            <label className={label}>
              {t("uhbAddressee")}
              <textarea
                value={s.addressee}
                onChange={(e) => patch({ addressee: e.target.value })}
                rows={2}
                className="w-full rounded-xl border border-border bg-card p-3 text-sm text-foreground"
              />
            </label>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className={label}>
                {t("uhbCreditorNo")}
                <input type="text" value={s.creditorNo} onChange={(e) => patch({ creditorNo: e.target.value })} className={field} />
              </label>
              <label className={label}>
                {t("uhbDepot")}
                <input type="text" value={s.depotCode} onChange={(e) => patch({ depotCode: e.target.value })} className={field} />
              </label>
              <label className={label}>
                {t("uhbInvoiceNote")}
                <input type="text" value={s.invoiceNote} onChange={(e) => patch({ invoiceNote: e.target.value })} className={field} />
              </label>
            </div>
          </div>
        </details>
      ) : (
        <p className="rounded-xl bg-muted/50 px-3 py-2 text-xs text-muted-foreground">{t("uhbEditExpectedHint")}</p>
      )}

      {/* 3. Дата поступления → срок поиска */}
      {paper && (
        <div className="space-y-2">
          <label className={label}>
            {t("uhbReceivedOn")} *
            <DateField value={s.receivedOn} onChange={(e) => patch({ receivedOn: e.target.value })} className={field} required />
          </label>
          {showDue && isDate(s.receivedOn) && (
            <div className="rounded-xl bg-muted/50 px-3 py-2 text-sm">
              <span className="font-medium">
                {dueAt ? tf("uhbSearchDue", { date: formatDate(dueAt, timeZone, locale) }) : "…"}
              </span>
              {!keepSavedDue && due?.stateMissing && (
                <p className="mt-1 text-xs text-warning">
                  {t("wtTemplateNoteNoState")}{" "}
                  {canSetState ? (
                    <Link prefetch={false} href="/settings/depots" className="font-medium underline">
                      {t("holidaysNoStateSet")}
                    </Link>
                  ) : (
                    t("holidaysNoStateAsk")
                  )}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* 4. Тур → водитель */}
      <div className="space-y-2">
        <label className={label}>
          {t("cformTourNo")}
          <SuggestInput
            value={s.tourNo}
            onChange={(v) => patch({ tourNo: v })}
            suggestions={tourList}
            className={field}
            inputMode="numeric"
          />
        </label>
        {splitLocked ? (
          <div className="space-y-1 rounded-xl border border-border p-3 text-sm">
            <p className="font-medium">{t("complaintDriver")}</p>
            <p>{driverName || t("cdrvUnknown")}</p>
            {lockedHint}
          </div>
        ) : (
          <>
            <DriverBlock
              hasTours={tours.length > 0}
              tourNumbers={tourNumbers}
              on={s.receivedOn || peopleOn}
              people={people}
              resolution={resolution}
              resolving={resolving}
              driverId={s.driverId}
              // Источник Warenschaden («из жалобы») у блока жалоб своего текста не имеет — строка ниже.
              driverSource={null}
              byReceivedDate={false}
              onPick={pickDriver}
              selectedName={
                s.driverId && s.driverId === link?.complaint?.driver_id
                  ? link.complaint.driverName
                  : s.driverId && s.driverId === claim?.driver_id
                    ? driverName
                    : ""
              }
              field={field}
              label={label}
            />
            {s.driverId && s.driverSource && !resolving && (
              <p className="text-xs text-muted-foreground">{t(`uhbDrvsrc_${s.driverSource}`)}</p>
            )}
          </>
        )}
      </div>

      {/* 5. Файлы бумаг с типом */}
      <div className="space-y-2">
        <p className="text-xs text-muted-foreground">{t("uhbFiles")}</p>
        {existingFiles.length > 0 && (
          <ul className="space-y-0.5 text-sm">
            {existingFiles.map((p, i) => (
              <li key={p}>
                {i + 1}. {t(`uhbFile_${claim?.source_file_kinds?.[p] ?? "other"}`)}
              </li>
            ))}
          </ul>
        )}
        <FileField
          multiple
          accept="image/*,application/pdf"
          aria-label={t("uhbFiles")}
          onChange={(e) => {
            const list = Array.from(e.target.files ?? []);
            // Первый файл новой бумаги — обычно сам UHB, остальное — «Другое»; тип правится ниже.
            const first: WarenschadenFileKind = existingFiles.length ? "other" : "uhb";
            setPicked(list.map((file, i) => ({ file, kind: i === 0 ? first : "other" })));
          }}
        />
        {picked.map((p, i) => (
          <label key={`${p.file.name}-${i}`} className={label}>
            <span className="block truncate">{p.file.name}</span>
            <select
              value={p.kind}
              aria-label={t("uhbFileKind")}
              onChange={(e) =>
                setPicked((cur) => cur.map((x, j) => (j === i ? { ...x, kind: e.target.value as WarenschadenFileKind } : x)))
              }
              className={field}
            >
              {WARENSCHADEN_FILE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`uhbFile_${k}`)}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>

      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
          {existsId && (
            <>
              {" "}
              <Link prefetch={false} href={`/warenschaden/${existsId}`} className="font-medium underline">
                {t("cbatchOpenExisting")}
              </Link>
            </>
          )}
        </p>
      )}
      <button
        type="submit"
        disabled={pending || blocked}
        className="min-h-11 w-full rounded-full bg-accent px-3 text-sm font-medium text-accent-foreground disabled:opacity-50"
      >
        {t("save")}
      </button>
      {editing && (
        <button
          type="button"
          onClick={() => void remove()}
          disabled={pending}
          className="min-h-11 w-full rounded-xl border border-danger px-3 text-sm font-medium text-danger disabled:opacity-50"
        >
          {t("uhbDelete")}
        </button>
      )}
      {dialog}
    </form>
  );
}
