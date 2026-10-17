"use client";

// Передача машины или вещи инвентаря в связанную фирму (спек 2026-10-07-linked-companies,
// «Передача: общее»). Открывается из меню «⋯» карточки, адрес `?transfer=1`; панель
// снизу через портал — по образцу MoveToLocation (переезд по локациям).
//
// Экран строится из ответа превью (функции базы 237/238 + проверка трекера): «Уедет»,
// «Останется у фирмы “А”», «Что изменится», «Почему нельзя». Строк, которых нет, не
// показываем. Кнопка «Передать» неактивна без галочки и пока у превью есть отказы;
// сами отказы стоят над кнопкой с текстом, что сделать.
//
// Возврат (`is_return`) — это не новая запись, а оживление прежней карточки: так и
// сказано; тур и отметки дней не восстанавливаются, и экран этого не обещает.
//
// Вещь (243): получатель — ФИРМА (инвентарь общий на фирму, 240): в списке только её
// название, `orgId` — головная; место выбирают из мест этой фирмы, которые человек
// правит (`inventoryTransferOptions`, подписи «Локация · Комната»). Машина — по локациям.
//
// После успеха панель закрывается в список своей локации (карточки переданного здесь
// больше нет — она в архиве). Исключение — штучная вещь: у неё у получателя новый
// QR-код, и панель остаётся с кнопкой «Напечатать наклейку». Печать живёт в фирме
// получателя (профили принтеров и вещь — там), поэтому кнопка входит в ту фирму и
// открывает её страницу наклеек; сама передача фирму не переключает.
import { useBackdropDismiss } from "@/lib/hooks/use-backdrop-dismiss";
import { useEffect, useState, useSyncExternalStore, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLeave } from "@/components/layout/use-leave";
import { createPortal } from "react-dom";
import { inventoryTransferOptions, type InventoryTransferOptions } from "@/lib/actions/company-transfer-options";
import {
  inventoryTransferPreview,
  transferInventoryItemToCompany,
  transferVehicleToCompany,
  vehicleTransferPreview,
} from "@/lib/actions/company-transfers";
import { switchCompany } from "@/lib/actions/depots";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { formatDate } from "@/lib/i18n/datetime";
import { formatKm } from "@/lib/fleet/key-tiles";
import { VEHICLE_DOC_KEY } from "@/lib/reports/labels";
import { formatDueMonth } from "@/lib/inspection/extinguisher";
import { formatQty, INV_CATEGORY_KEY, unitWord } from "@/lib/inventory/labels";
import { blockerErrorCode, transferErrorForUser } from "@/lib/linked/transfer-labels";
import { parseBlocker } from "@/lib/linked/logic";
import type { InventoryTransferPreview, VehicleTransferPreview } from "@/lib/linked/types";
import type { Locale } from "@/lib/i18n/messages";
import type { ItemCategory, ItemUnit } from "@/types/inventory";

const subscribeNoop = () => () => {};

export interface TransferTarget {
  orgId: string;
  /** Головная организация фирмы-получателя: по ней «Напечатать наклейку» входит в эту фирму. */
  companyId: string;
  companyName: string;
  locationName: string;
  isHead: boolean;
}

/** Вещь инвентаря: нужен вид и единица, чтобы показать поле количества. */
export interface TransferItemInfo {
  kind: "piece" | "stock";
  unit: ItemUnit;
  quantity: number | null;
}

type Preview = VehicleTransferPreview | InventoryTransferPreview;
type PreviewResult = { key: string; targetOrg: string; preview?: Preview; error?: string };
type Done = { companyId: string; companyName: string; inventoryNumber: string };

/** Количество из поля ввода: запятая или точка; пустое и нечисло — null. */
export function parseQuantity(raw: string): number | null {
  const n = Number(raw.trim().replace(",", "."));
  return raw.trim() !== "" && Number.isFinite(n) ? n : null;
}

export function TransferSheet({
  kind,
  id,
  name,
  fromName,
  targets,
  basePath,
  listPath,
  item,
}: {
  kind: "vehicle" | "inventory_item";
  id: string;
  /** Госномер или название вещи — в шапке панели. */
  name: string;
  /** Название нашей фирмы — в заголовке «Останется у фирмы …». */
  fromName: string;
  targets: TransferTarget[];
  /** Куда вернуться, не передавая, — карточка без `?transfer=1`. */
  basePath: string;
  /** Куда закрыться после передачи: список своей локации. */
  listPath: string;
  item?: TransferItemInfo;
}) {
  const { t, tf, tError, locale } = useI18n();
  const router = useRouter();
  const leave = useLeave();
  const [pending, start] = useTransition();
  const [targetId, setTargetId] = useState(targets.length === 1 ? targets[0].orgId : "");
  const [placeId, setPlaceId] = useState("");
  const [qty, setQty] = useState("");
  const [targetItemId, setTargetItemId] = useState("");
  const [ack, setAck] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const mounted = useSyncExternalStore(subscribeNoop, () => true, () => false);

  const isItem = kind === "inventory_item";
  const isStock = isItem && item?.kind === "stock";
  const target = targets.find((x) => x.orgId === targetId) ?? null;
  const qtyNum = isStock ? parseQuantity(qty) : null;
  // Машина едет в локацию: «Фирма · Локация». Вещь — в фирму (243): только название.
  const targetLabel = (x: TransferTarget) =>
    isItem ? x.companyName : `${x.companyName} · ${x.locationName || t("depotHead")}`;

  // Панель открыта переходом (?transfer=1) — закрывает её шаг назад, а не replace: тот клал
  // карточку в историю второй раз (17.10). Передали — вещи здесь больше нет, в список.
  const close = () => (done ? router.replace(listPath) : leave.back(basePath));

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  // Превью. Ключ — всё, от чего оно зависит; ответ чужого ключа игнорируем (человек
  // успел поменять поле), а «идёт проверка» выводим из несовпадения ключей.
  // Место нужно только новой записи: в существующую позицию приходят без места.
  const placeArg = isItem && !targetItemId ? placeId || null : null;
  const previewKey = target
    ? JSON.stringify([id, target.orgId, placeArg, qtyNum, isStock ? targetItemId || null : null])
    : null;
  const [result, setResult] = useState<PreviewResult | null>(null);
  useEffect(() => {
    if (!previewKey || !target) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      const load: Promise<Preview> = isItem
        ? inventoryTransferPreview(id, target.orgId, placeArg, qtyNum, isStock ? targetItemId || null : null)
        : vehicleTransferPreview(id, target.orgId);
      const targetOrg = target.orgId;
      load
        .then((preview) => !cancelled && setResult({ key: previewKey, targetOrg, preview }))
        .catch(
          (e) =>
            !cancelled &&
            setResult({ key: previewKey, targetOrg, error: tError(transferErrorForUser(errorCode(e), t, locale)) }),
        );
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // Ключ уже содержит все входы; tError/t пересоздаются каждым рендером.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey]);
  const current = result && result.key === previewKey ? result : null;
  const checking = previewKey !== null && current === null;
  const preview = current?.preview ?? null;

  const blockers = preview?.blockers ?? [];
  // Последний ответ превью для этой фирмы — даже пока идёт перепроверка: поле места на
  // возврате не должно мигать от каждого нажатия.
  const last = result && target && result.targetOrg === target.orgId ? (result.preview ?? null) : null;
  const lastReturn = last?.is_return === true;
  // Возврат (финальное ревью 08.10): вещь оживает в прежнем месте, а если оно в архиве
  // или человеку не правится (243), база просит место (`place_required`) — из мест той же
  // фирмы-получателя. Тогда поле места есть и на возврате.
  const placeCodes = ["place_required", "place_other_org", "place_no_right", "place_archived"];
  const returnNeedsPlace =
    isItem && lastReturn && (Boolean(placeId) || (last?.blockers ?? []).some((b) => placeCodes.includes(parseBlocker(b).code)));
  // Пока человек не выбрал место или не ввёл количество, «Выбери место» в списке
  // отказов — красный упрёк раньше времени: подсказка стоит у самого поля, а кнопка
  // и так закрыта (отказ остаётся в `blockers`).
  const shownBlockers = blockers.filter((b) => {
    const { code } = parseBlocker(b);
    if (code === "place_required") return Boolean(placeId);
    if (code === "qty_invalid") return qty.trim() !== "";
    return true;
  });
  const needsPlace = isItem && !targetItemId && (!lastReturn || returnNeedsPlace);

  // Места и позиции получателя — только у вещи, и только когда фирма выбрана. Возврат
  // ложится на ту же головную (243), поэтому места — те же.
  const [optionsFor, setOptionsFor] = useState<{ orgId: string; data?: InventoryTransferOptions; error?: string } | null>(null);
  const wantOptions = isItem && target ? target.orgId : null;
  useEffect(() => {
    if (!wantOptions) return;
    let cancelled = false;
    inventoryTransferOptions(wantOptions)
      .then((data) => !cancelled && setOptionsFor({ orgId: wantOptions, data }))
      .catch((e) => !cancelled && setOptionsFor({ orgId: wantOptions, error: tError(errorCode(e)) }));
    return () => {
      cancelled = true;
    };
    // tError пересоздаётся каждым рендером провайдера и в зависимости не нужен.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantOptions]);
  const options = optionsFor && optionsFor.orgId === wantOptions ? optionsFor : null;
  const canSubmit =
    Boolean(preview) && !checking && blockers.length === 0 && ack && !pending && (!needsPlace || Boolean(placeId));

  function submit() {
    if (!target || !preview || !canSubmit) return;
    setError(null);
    start(async () => {
      try {
        if (!isItem) {
          await transferVehicleToCompany(id, target.orgId, true);
          router.replace(listPath);
          router.refresh();
          return;
        }
        const res = await transferInventoryItemToCompany(
          id,
          target.orgId,
          placeArg,
          qtyNum,
          isStock ? targetItemId || null : null,
          true,
        );
        if (item?.kind === "piece" && !res.isReturn) {
          // Штучная вещь: у получателя новый QR — оставляем панель с кнопкой печати.
          // При возврате код прежний: старая наклейка снова годится, печатать нечего.
          // Страницу не обновляем: действие уже сбросило кэш, а вторая перезагрузка — лишняя.
          setDone({ companyId: target.companyId, companyName: target.companyName, inventoryNumber: res.inventoryNumber });
          return;
        }
        router.replace(listPath);
        router.refresh();
      } catch (e) {
        setError(tError(transferErrorForUser(errorCode(e), t, locale)));
      }
    });
  }

  function printLabel() {
    if (!done) return;
    setError(null);
    start(async () => {
      try {
        // Вход в фирму-получатель сразу на её страницу наклеек (редирект на сервере).
        await switchCompany(done.companyId, "/inventory/labels");
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  }

  const backdrop = useBackdropDismiss(close);
  if (!mounted) return null;
  return createPortal(
    <div className="fixed inset-0 z-[70] flex h-[100dvh] items-end justify-center bg-black/60" {...backdrop} role="dialog" aria-modal="true" aria-label={t("lnkTrTitle")}>
      <div
        className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-border p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-[0_-12px_40px_rgba(0,0,0,.6)]"
        style={{ background: "var(--card)" }}
      >
        <div className="mx-auto mb-2 h-1 w-9 rounded-full bg-border" />
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-base font-semibold">{t("lnkTrTitle")}</p>
            <p className="truncate text-xs text-muted-foreground">{name}</p>
          </div>
          <button type="button" onClick={close} aria-label={t("cancel")} className="-mr-1 -mt-1 flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted">✕</button>
        </div>

        {done ? (
          <div className="mt-3 space-y-3">
            <p role="status" className="rounded-xl bg-success/10 p-3 text-sm">
              {tf("lnkTrDoneItem", { name: done.companyName, n: done.inventoryNumber })}
            </p>
            <p className="text-xs text-muted-foreground">{t("lnkTrPrintHint")}</p>
            {error && <p role="alert" className="text-sm text-danger">{error}</p>}
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={printLabel} disabled={pending} className="min-h-11 flex-1 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50">
                {t("lnkTrPrint")}
              </button>
              <button type="button" onClick={close} className="min-h-11 rounded-full border border-border px-4 text-sm hover:bg-muted">
                {t("lnkTrClose")}
              </button>
            </div>
          </div>
        ) : (
          <>
            <p className="mt-3 text-xs text-muted-foreground">{t(isItem ? "lnkTrHintItem" : "lnkTrHintVehicle")}</p>

            <label className="mt-3 block text-xs font-medium text-muted-foreground" htmlFor="lnk-tr-target">{t("lnkTrTo")}</label>
            <select
              id="lnk-tr-target"
              value={targetId}
              onChange={(e) => {
                setTargetId(e.target.value);
                setPlaceId("");
                setTargetItemId("");
                setAck(false);
                setError(null);
              }}
              className="mt-1 min-h-11 w-full rounded-xl border border-border bg-background px-3 text-sm"
            >
              <option value="">{t(isItem ? "lnkTrPickCompany" : "lnkTrPickTarget")}</option>
              {targets.map((x) => (
                <option key={x.orgId} value={x.orgId}>{targetLabel(x)}</option>
              ))}
            </select>

            {isStock && item && target && (
              <div className="mt-3 grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-medium text-muted-foreground" htmlFor="lnk-tr-qty">{t("lnkTrQty")}</label>
                  <input
                    id="lnk-tr-qty"
                    inputMode="decimal"
                    value={qty}
                    onChange={(e) => setQty(e.target.value)}
                    className="mt-1 min-h-11 w-full rounded-xl border border-border bg-background px-3 text-sm"
                  />
                  {item.quantity != null && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {tf("lnkTrQtyHave", { n: `${formatQty(item.quantity, locale)} ${unitWord(item.quantity, item.unit, locale, t)}` })}
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-muted-foreground" htmlFor="lnk-tr-item">{t("lnkTrTargetItem")}</label>
                  <select
                    id="lnk-tr-item"
                    value={targetItemId}
                    onChange={(e) => setTargetItemId(e.target.value)}
                    className="mt-1 min-h-11 w-full rounded-xl border border-border bg-background px-3 text-sm"
                  >
                    <option value="">{t("lnkTrNewItem")}</option>
                    {(options?.data?.stockItems ?? []).map((s) => (
                      <option key={s.id} value={s.id}>{s.name} · {s.inventoryNumber}</option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {isItem && target && needsPlace && (
              <div className="mt-3">
                <label className="block text-xs font-medium text-muted-foreground" htmlFor="lnk-tr-place">{t("lnkTrPlace")}</label>
                <select
                  id="lnk-tr-place"
                  value={placeId}
                  onChange={(e) => setPlaceId(e.target.value)}
                  className="mt-1 min-h-11 w-full rounded-xl border border-border bg-background px-3 text-sm"
                >
                  <option value="">{t("lnkTrPlacePick")}</option>
                  {(options?.data?.places ?? []).map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
                {lastReturn && <p className="mt-1 text-xs text-muted-foreground">{t("lnkTrReturnPlace")}</p>}
                {options?.data && options.data.places.length === 0 && (
                  <p className="mt-1 text-xs text-warning">{t("lnkTrNoPlaces")}</p>
                )}
                {options?.error && <p role="alert" className="mt-1 text-xs text-danger">{options.error}</p>}
              </div>
            )}

            {!target && <p className="mt-3 text-xs text-muted-foreground">{t("lnkTrPickFirst")}</p>}
            {target && checking && <p role="status" className="mt-3 text-xs text-muted-foreground">{t("lnkTrChecking")}</p>}
            {current?.error && <p role="alert" className="mt-3 text-sm text-danger">{current.error}</p>}

            {/* Отказы — выше превью: иначе их закрывает прилипшая кнопка, а человек видит
                серую кнопку без объяснения. */}
            {shownBlockers.length > 0 && !checking && (
              <section className="mt-3 rounded-xl border border-danger/40 bg-danger/10 p-3" aria-label={t("lnkTrBlockers")}>
                <h3 className="text-sm font-medium text-danger">{t("lnkTrBlockers")}</h3>
                <ul className="mt-1 space-y-1 text-sm">
                  {shownBlockers.map((b) => (
                    <li key={b}>
                      {tError(blockerErrorCode(b, locale))}
                      {/* Неподписанный акт (решение AA): у импортированного напоминания нет —
                          ведём прямо туда, где его дозаполняют. */}
                      {!isItem && parseBlocker(b).code === "unsigned_damage" && (
                        <>
                          {" "}
                          <Link prefetch={false} href={`/fleet/${id}/damage`} className="font-medium underline">
                            {t("lnkBlockOpenDamage")}
                          </Link>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {preview && !checking && (
              <PreviewBody
                kind={kind}
                preview={preview}
                fromName={fromName}
                qty={qtyNum}
                item={item}
                locale={locale}
              />
            )}

            {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}

            {/* Галочка и кнопка прилипают к низу панели: на телефоне превью длиннее экрана,
                и без этого кнопка уезжала бы за край. Тень цвета карточки закрывает нижний
                отступ панели: без неё под кнопкой просвечивал прокрученный текст (как в
                формах отчётов). */}
            <div className="sticky bottom-0 z-10 -mx-4 mt-3 border-t border-border px-4 pt-3 shadow-[0_3rem_0_0_var(--card)]" style={{ background: "var(--card)" }}>
              {target && (
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={ack}
                    onChange={(e) => setAck(e.target.checked)}
                    className="mt-0.5 size-5 shrink-0"
                  />
                  <span>{tf("lnkTrAck", { name: target.companyName })}</span>
                </label>
              )}
              <button
                type="button"
                disabled={!canSubmit}
                onClick={submit}
                className="mt-3 min-h-11 w-full rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50"
              >
                {t("lnkTrSubmit")}
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

// ── Разделы превью ───────────────────────────────────────────────────────────

function Section({ title, lines }: { title: string; lines: string[] }) {
  if (lines.length === 0) return null;
  return (
    <section className="mt-3">
      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground">{title}</h3>
      <ul className="mt-1 space-y-0.5 text-sm">
        {lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
    </section>
  );
}

function PreviewBody({
  kind,
  preview,
  fromName,
  qty,
  item,
  locale,
}: {
  kind: "vehicle" | "inventory_item";
  preview: Preview;
  fromName: string;
  qty: number | null;
  item?: TransferItemInfo;
  locale: Locale;
}) {
  const { t, tf } = useI18n();
  const lines =
    kind === "vehicle"
      ? vehicleLines(preview as VehicleTransferPreview, t, tf, locale)
      : inventoryLines(preview as InventoryTransferPreview, t, tf, locale, qty, item);
  const isReturn = preview.is_return === true;
  return (
    <div>
      {isReturn && (
        <p role="status" className="mt-3 rounded-xl bg-accent/10 p-3 text-sm">
          {t(kind === "vehicle" ? "lnkTrReturnVehicle" : "lnkTrReturnItem")}
        </p>
      )}
      <Section title={t("lnkTrGoes")} lines={lines.goes} />
      <Section title={tf("lnkTrStays", { name: fromName })} lines={lines.stays} />
      <Section title={t("lnkTrChanges")} lines={lines.changes} />
    </div>
  );
}

type T = (key: string) => string;
type Tf = (key: string, params: Record<string, string | number>) => string;
type Lines = { goes: string[]; stays: string[]; changes: string[] };

const DAY_MARK_CODES = ["E", "W", "S"];

function vehicleLines(p: VehicleTransferPreview, t: T, tf: Tf, locale: Locale): Lines {
  const g = p.goes;
  const c = p.changes;
  const s = p.stays;
  const goes: string[] = [];
  goes.push([g.plate_number, [g.make, g.model].filter(Boolean).join(" "), g.year].filter(Boolean).join(" · "));
  if (g.odometer > 0) goes.push(`${t("odometer")}: ${formatKm(g.odometer, locale)}`);
  if (g.documents.length > 0) {
    const list = g.documents
      .map((d) => {
        const label = t(VEHICLE_DOC_KEY[d.doc_type] ?? "otherDoc");
        return d.expires_on ? `${label} (${formatDate(d.expires_on, null, locale)})` : label;
      })
      .join(", ");
    goes.push(tf("lnkGoDocs", { list }));
  }
  if (g.service_points) goes.push(tf("lnkGoServicePoints", { n: g.service_points }));
  if (g.fire_extinguisher_due) goes.push(tf("lnkGoFx", { date: formatDueMonth(g.fire_extinguisher_due) }));
  if (g.damage_marks > 0) goes.push(tf("lnkGoDamage", { n: g.damage_marks }));

  const stays: string[] = [];
  const count = (key: string, n: number) => n > 0 && stays.push(tf(key, { n }));
  count("lnkStFuel", s.fuel_entries);
  count("lnkStRepairs", s.repairs);
  count("lnkStInspections", s.inspections);
  count("lnkStDamage", s.damage_reports);
  count("lnkStHandovers", s.handovers);
  count("lnkStAccidents", s.accidents);
  count("lnkStFines", s.fines);
  count("lnkStInsurance", s.insurance_policies);
  count("lnkStDocs", s.documents_staying);
  count("lnkStTasks", s.tasks);

  const changes: string[] = [];
  if (p.is_return && c.fleet_number_after) changes.push(tf("lnkChFleetBack", { after: c.fleet_number_after }));
  else if (c.fleet_number_after && c.fleet_number_before && c.fleet_number_after === c.fleet_number_before) {
    // Тот же номер: «1 → 1» выглядит ошибкой, говорим прямо.
    changes.push(tf("lnkChFleetBack", { after: c.fleet_number_after }));
  } else if (c.fleet_number_after && c.fleet_number_before) changes.push(tf("lnkChFleetTo", { before: c.fleet_number_before, after: c.fleet_number_after }));
  else if (c.fleet_number_before) changes.push(tf("lnkChFleet", { before: c.fleet_number_before }));
  if (c.tour_cleared) changes.push(t("lnkChTour"));
  if (c.day_marks_removed.length > 0) {
    const list = c.day_marks_removed
      .map((m) => `${formatDate(m.day, null, locale)} ${DAY_MARK_CODES.includes(m.code) ? m.code : ""}`.trim())
      .join(", ");
    changes.push(tf("lnkChDayMarks", { list }));
  }
  if (c.service_points_unmatched) changes.push(tf("lnkChServiceUnmatched", { n: c.service_points_unmatched }));
  if (c.tracker_stays) changes.push(t("lnkChTracker"));
  // Только при возврате: отметки, закрытые ремонтом у получателя, на ожившей карточке открыты.
  if (p.is_return && c.marks_left_open) changes.push(tf("lnkChMarksOpen", { n: c.marks_left_open }));
  return { goes, stays, changes };
}

function inventoryLines(
  p: InventoryTransferPreview,
  t: T,
  tf: Tf,
  locale: Locale,
  qty: number | null,
  item?: TransferItemInfo,
): Lines {
  const g = p.goes;
  const c = p.changes;
  const goes: string[] = [];
  goes.push(`${g.name} · ${g.inventory_number}`);
  goes.push(t(INV_CATEGORY_KEY[g.category as ItemCategory] ?? "invCatOther"));
  if (p.kind === "stock") {
    const n = qty ?? 0;
    if (qty != null && qty > 0) goes.push(tf("lnkGoQty", { n: `${formatQty(n, locale)} ${unitWord(n, (item?.unit ?? g.unit) as ItemUnit, locale, t)}` }));
  }
  const files = [g.has_photo && t("invPhoto"), g.has_receipt && t("invReceipt")].filter(Boolean) as string[];
  if (files.length > 0) goes.push(tf("lnkGoFiles", { list: files.join(", ") }));

  const stays: string[] = [];
  if (p.stays.events > 0) stays.push(tf("lnkStEvents", { n: p.stays.events }));

  const changes: string[] = [];
  if (p.is_return && c.inventory_number_after) changes.push(tf("lnkChNumberBack", { after: c.inventory_number_after }));
  else if (c.inventory_number_after) changes.push(tf("lnkChNumber", { before: c.inventory_number_before, after: c.inventory_number_after }));
  else if (p.kind === "piece") changes.push(tf("lnkChNumberNew", { before: c.inventory_number_before }));
  if (p.kind === "piece" && c.new_qr === true) changes.push(t("lnkChNewQr"));
  if (p.kind === "piece" && c.new_qr === false) changes.push(t("lnkChSameQr"));
  if (c.place_after) changes.push(tf("lnkChPlace", { place: c.place_after }));
  // Остаток вещи неизвестен (скрыт слепым счётом) — «у вас останется N» не показываем.
  if (item?.quantity != null && c.quantity_after_source != null && c.quantity_after_target != null) {
    const u = (item?.unit ?? g.unit) as ItemUnit;
    const fmt = (n: number) => `${formatQty(n, locale)} ${unitWord(n, u, locale, t)}`;
    changes.push(tf("lnkChQty", { src: fmt(c.quantity_after_source), tgt: fmt(c.quantity_after_target) }));
  }
  return { goes, stays, changes };
}
