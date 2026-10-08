// Карточка вещи (спек 8, макет «Экран 2 · карточка вещи»): фото, номер, статус,
// место, покупка, журнал, ряд действий. Действия открываются шторкой по адресу
// `?a=…`; данные для неё (места, локации переноса) читает сервер.
//
// Inventursperre: вещь в снимке открытого пересчёта — кнопки состояния
// выключены, сказано, какой пересчёт держит; у вещи по количеству при слепом
// счёте вместо остатка «скрыто на время пересчёта».
import { notFound, redirect } from "next/navigation";
import {
  canEditModule,
  canWrite,
  getSessionContext,
  hasModuleAccess,
  hasModuleEditRight,
  type OrgSessionContext,
} from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { isObserverWithoutSupport } from "@/lib/auth/report-access";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatDate } from "@/lib/i18n/datetime";
import { loadItem, loadPlaces } from "@/lib/inventory/query";
import { signedItemFileUrl } from "@/lib/inventory/files-server";
import { labelProfileOrgId, loadLabelProfiles } from "@/lib/inventory/label-profiles-server";
import { relocateTargets, relocateTargetsWithPlaces } from "@/lib/inventory/relocate-targets";
import { itemShortUrl, qrPath } from "@/lib/inventory/qr";
import {
  formatEuro,
  formatQty,
  INV_CATEGORY_KEY,
  INV_CONDITION_KEY,
  INV_DISPOSAL_KEY,
  INV_KIND_KEY,
  INV_STATUS_KEY,
  INV_VALUE_CLASS_KEY,
  qtyWithUnit,
  unitWord,
} from "@/lib/inventory/labels";
import { AppIcon } from "@/components/ui/app-icon";
import { CardSheet } from "@/components/cards/card-sheet";
import { ItemActions } from "@/components/inventory/item-actions";
import { ItemFiles } from "@/components/inventory/item-files";
import { InventoryItemMenu } from "@/components/inventory/item-menu";
import { ItemJournal } from "@/components/inventory/item-journal";
import { MoveDialog } from "@/components/inventory/move-dialog";
import { RelocateDialog } from "@/components/inventory/relocate-dialog";
import { BookDialog } from "@/components/inventory/book-dialog";
import { DisposeDialog } from "@/components/inventory/dispose-dialog";
import { MissingDialog } from "@/components/inventory/missing-dialog";
import { RestoreDialog } from "@/components/inventory/restore-dialog";
import { TransferSheet } from "@/components/linked/transfer-sheet";
import { transferTargets } from "@/lib/actions/company-transfers";
import { PastHistory } from "@/components/linked/past-history";
import { OtherCompanyRecord } from "@/components/linked/other-company-record";
import { RecordElsewhere } from "@/components/locations/record-elsewhere";
import { findRecordOrg, loadPastHistory } from "@/lib/linked/history-server";
import { transferredAway } from "@/lib/linked/logic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const STATUS_TONE = {
  active: "bg-success/10 text-success",
  missing: "bg-danger/10 text-danger",
  disposed: "bg-muted text-muted-foreground",
} as const;

export default async function InventoryItemPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ a?: string; created?: string; photo?: string; transfer?: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!hasModuleAccess(session, "inventory")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const canEdit = canEditModule(session, "inventory");
  const org = session as OrgSessionContext;

  const [{ id }, sp] = await Promise.all([params, searchParams]);
  if (!UUID_RE.test(id)) notFound();
  // Вещь и её «Прошлая история» (журнал передач) — одной волной: история зависит только от id.
  const [view, pastHistory] = await Promise.all([loadItem(org, id), loadPastHistory("inventory_item", id)]);
  if (!view) {
    // Ссылка на вещь другой своей организации: вместо «не найдено» — переход туда.
    // Лишний запрос — только на этой ветке. Локация СВОЕЙ фирмы — экран «Все локации»
    // («это в локации X», как у машины); ДРУГАЯ фирма — вопрос «переключиться?».
    const other = await findRecordOrg("inventory_item", id);
    const ownDepot = other ? session.depots.find((d) => d.id === other.orgId) : undefined;
    if (other && ownDepot && other.orgId !== session.organization.id) {
      return (
        <RecordElsewhere
          locale={locale}
          depot={ownDepot}
          path={`/inventory/${id}`}
          back={{ href: "/inventory", label: t(locale, "inventory") }}
        />
      );
    }
    if (other && !ownDepot && other.orgId !== session.organization.id) {
      return (
        <OtherCompanyRecord
          kind="inventory_item"
          recordId={id}
          companyName={other.companyName}
          placeName={other.placeName}
          currentName={session.company?.name ?? session.organization.name}
          homeHref={homePath(session)}
        />
      );
    }
    notFound();
  }
  const { item, lock } = view;
  const disposed = item.status === "disposed";
  // Передана в связанную фирму (238): вещь жива у получателя — «Восстановить» здесь нет,
  // вернуть её можно только обратной передачей (страж базы держит это и без экрана).
  const handedAway = disposed && item.disposal_reason === "transferred";
  const awayTo = handedAway ? transferredAway(pastHistory, id) : null;
  const base = `/inventory/${id}`;

  // Какую шторку открыть: только для правки и только там, где действие возможно.
  const stateOpen = canEdit && !disposed && !lock;
  const sheet =
    stateOpen && sp.a === "move" ? "move"
    : stateOpen && item.kind === "stock" && (sp.a === "in" || sp.a === "out" || sp.a === "correct") ? sp.a
    : stateOpen && sp.a === "missing" && item.status === "active" ? "missing"
    : stateOpen && sp.a === "found" && item.status === "missing" ? "found"
    : stateOpen && sp.a === "dispose" ? "dispose"
    : stateOpen && sp.a === "relocate" ? "relocate"
    : canEdit && disposed && !handedAway && sp.a === "restore" ? "restore"
    : null;

  // «⋯ → Печать наклейки» (спек 2026-10-07-ptouch-labels § 8): печатать может и тот, у кого
  // «Инвентарь» на просмотр; наблюдатель без поддержки — нет (маршрут печати откажет), у
  // списанной вещи наклейки нет. Профили принтеров — только когда меню есть.
  const canPrint = !isObserverWithoutSupport(session) && !disposed;

  const [photoUrl, receiptUrl, targets, relocate, places, profiles, transferOptions] = await Promise.all([
    item.photo_path ? signedItemFileUrl(org, id, item.photo_path) : Promise.resolve(null),
    item.receipt_path ? signedItemFileUrl(org, id, item.receipt_path) : Promise.resolve(null),
    canEdit && !disposed ? relocateTargets(org) : Promise.resolve([]),
    sheet === "relocate" ? relocateTargetsWithPlaces(org, t(locale, "depotHead")) : Promise.resolve([]),
    sheet === "move" || sheet === "restore" ? loadPlaces(org) : Promise.resolve([]),
    canPrint ? loadLabelProfiles(org) : Promise.resolve([]),
    // Куда можно передать (связанные фирмы); сбой чтения не роняет карточку. Без проверки
    // «списана»: после передачи штучной вещи карточка здесь уже списана, а панель с
    // кнопкой «Напечатать наклейку» должна пережить обновление страницы.
    canEdit ? transferTargets("inventory_item").catch(() => []) : Promise.resolve([]),
  ]);
  const activePlaces = places.filter((p) => !p.archived_at).map((p) => ({ id: p.id, name: p.name }));

  const sheetTitle: Record<string, string> = {
    move: t(locale, "invActMove"),
    in: t(locale, "invActBookIn"),
    out: t(locale, "invActBookOut"),
    correct: t(locale, "invActCorrect"),
    missing: t(locale, "invActMarkMissing"),
    found: t(locale, "invActMarkFound"),
    dispose: t(locale, "invActDispose"),
    relocate: t(locale, "invActRelocate"),
    restore: t(locale, "invActRestore"),
  };

  const qr = qrPath(itemShortUrl(item.qr_code));

  const purchase: [string, string][] = [
    [t(locale, "invPurchasedOn"), formatDate(item.purchased_on, null, locale)],
    [
      t(locale, item.kind === "piece" ? "invUnitCostPiece" : "invUnitCostStock"),
      item.unit_cost_net != null ? formatEuro(item.unit_cost_net, locale) : "",
    ],
    [t(locale, "invSupplier"), item.supplier ?? ""],
    [t(locale, "invInvoiceNumber"), item.invoice_number ?? ""],
    [t(locale, "invWarrantyUntil"), formatDate(item.warranty_until, null, locale)],
  ];
  const details: [string, string][] = [
    [t(locale, "invCategory"), t(locale, INV_CATEGORY_KEY[item.category])],
    [t(locale, "invCondition"), t(locale, INV_CONDITION_KEY[item.condition])],
    // Производитель и модель — отдельными строками (QA M10: «Hersteller: Epson EB-W51»).
    [t(locale, "invManufacturer"), item.manufacturer ?? ""],
    [t(locale, "invModel"), item.model ?? ""],
    [t(locale, "invSerial"), item.serial_number ?? ""],
    [t(locale, "invLegacyLabel"), item.legacy_label ?? ""],
    [
      t(locale, "invLabelApplied"),
      item.label_applied_at ? formatDate(item.label_applied_at, session.organization.timezone, locale) : t(locale, "invLabelNotYet"),
    ],
    [t(locale, "invLastCounted"), formatDate(item.last_counted_at, session.organization.timezone, locale)],
  ];

  return (
    <div className="space-y-3">
      {/* page-lead: «Назад» на ПК встаёт в эту строку (globals.css — раздел без колонки);
          пустая (нет «⋯») убрана, и «Назад» стоит своей строкой над карточкой. На телефоне
          пустая строка тоже скрыта — иначе space-y давал лишний отступ над шапкой. */}
      <div className="page-lead flex items-center justify-end gap-2 empty:hidden">
        {canPrint && (
          <InventoryItemMenu
            item={{
              id: item.id,
              number: item.inventory_number,
              name: item.name,
              qrCode: item.qr_code,
              applied: Boolean(item.label_applied_at),
            }}
            profiles={profiles}
            companyId={labelProfileOrgId(org)}
            canEdit={canEdit}
            readOnly={!canWrite(session) && hasModuleEditRight(session, "inventory")}
          />
        )}
      </div>
      {sp.created && (
        <p className="rounded-xl bg-success/10 p-3 text-sm" role="status">
          {tFormat(locale, item.number_source === "generated" ? "invCreatedGenerated" : "invCreatedOwn", {
            n: item.inventory_number,
          })}
        </p>
      )}
      {sp.photo === "failed" && (
        <p className="rounded-xl bg-warning/10 p-3 text-sm text-warning" role="alert">
          {t(locale, "invPhotoFailed")}
        </p>
      )}

      {/* Шапка: фото, номер, статус, название. */}
      <div className="flex gap-3">
        <div className="size-24 shrink-0 overflow-hidden rounded-2xl bg-muted">
          {photoUrl ? (
            <a href={photoUrl} target="_blank" rel="noopener noreferrer" aria-label={t(locale, "photoOpen")}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photoUrl} alt="" className="size-full object-cover" />
            </a>
          ) : (
            <span className="flex size-full items-center justify-center text-muted-foreground">
              <AppIcon name="package" className="size-8" />
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-semibold text-accent">{item.inventory_number}</span>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS_TONE[item.status]}`}>
              {t(locale, INV_STATUS_KEY[item.status])}
            </span>
          </div>
          <h1 className="mt-0.5 text-lg font-semibold leading-snug break-words">{item.name}</h1>
          <p className="text-xs text-muted-foreground">
            {t(locale, INV_KIND_KEY[item.kind])} · {t(locale, INV_CATEGORY_KEY[item.category])}
          </p>
        </div>
      </div>

      {/* «Прошлая история» — штучная вещь бывала в связанной фирме. У количественной
          истории нет (финальное ревью 08.10): «как мяч» у неё не бывает, позиция после
          передачи жива, а приход и расход видны в журнале строками «В фирму …» / «Из фирмы …». */}
      {item.kind === "piece" && <PastHistory kind="inventory_item" segments={pastHistory} />}

      {/* Количество — у вещи по количеству. */}
      {item.kind === "stock" && (
        <div className="rounded-2xl bg-card p-4 shadow-sm">
          <p className="text-xs text-muted-foreground">{t(locale, "invBalance")}</p>
          {view.quantityHidden ? (
            <p className="mt-1 flex items-center gap-2 text-sm text-muted-foreground">
              <AppIcon name="eye" className="size-4" />
              {t(locale, "invQtyHidden")}
            </p>
          ) : (
            <div className="flex items-end justify-between gap-2">
              <p className={`text-3xl font-bold tabular-nums ${view.belowMinimum ? "text-warning" : ""}`}>
                {formatQty(item.quantity ?? 0, locale)}{" "}
                <span className="text-base font-normal text-muted-foreground">
                  {unitWord(item.quantity ?? 0, item.unit, locale, (k) => t(locale, k))}
                </span>
              </p>
              {item.min_quantity != null && (
                // «Mindestbestand: 10» всегда; ниже минимума — отдельной пометкой, а не
                // «Wenig: 10» (читалось как «мало: 10 штук», QA M8).
                <p className={`text-right text-sm ${view.belowMinimum ? "font-medium text-warning" : "text-muted-foreground"}`}>
                  {view.belowMinimum && <span className="block text-xs">{t(locale, "invLow")}</span>}
                  {t(locale, "invMinQuantity")}: {qtyWithUnit(item.min_quantity, item.unit, locale, (k) => t(locale, k))}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Место. */}
      <div className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-xs text-muted-foreground">{t(locale, "invPlace")}</p>
        <p className="mt-0.5 flex items-center gap-2 text-sm font-medium">
          <AppIcon name="map" className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0">
            {view.place?.name ?? "—"}
            {item.place_detail && <span className="font-normal text-muted-foreground"> · {item.place_detail}</span>}
          </span>
        </p>
        {view.place?.archived_at && (
          <p className="mt-1 text-xs text-warning">{t(locale, "invPlaceIsArchived")}</p>
        )}
      </div>

      {/* Списание — итог виден и в карточке. */}
      {disposed && (
        <div className="rounded-2xl bg-card p-4 text-sm shadow-sm">
          <p className="font-medium">
            {t(locale, "invStatusDisposed")} · {formatDate(item.disposed_on, null, locale)}
          </p>
          {awayTo ? (
            <p className="text-muted-foreground">{tFormat(locale, "lnkTransferredTo", { name: awayTo.companyName })}</p>
          ) : item.disposal_reason && (
            <p className="text-muted-foreground">{t(locale, INV_DISPOSAL_KEY[item.disposal_reason])}</p>
          )}
          {item.disposal_proceeds_net != null && (
            <p className="text-muted-foreground">
              {t(locale, "invProceeds")}: {formatEuro(item.disposal_proceeds_net, locale)}
            </p>
          )}
          {item.disposal_note && <p className="text-muted-foreground">{item.disposal_note}</p>}
        </div>
      )}

      {canEdit && (
        <ItemActions
          itemId={item.id}
          kind={item.kind}
          status={item.status}
          lockTitle={lock?.title ?? null}
          canDelete={view.canDelete}
          canRestore={!handedAway}
          canRelocate={targets.length > 0}
          canTransfer={!disposed && transferOptions.length > 0}
          labelApplied={Boolean(item.label_applied_at)}
        />
      )}
      {!canEdit && lock && (
        <p className="flex items-start gap-2 rounded-xl bg-warning/10 p-3 text-sm text-warning" role="status">
          <AppIcon name="lock" className="mt-0.5 size-4 shrink-0" />
          <span>{tFormat(locale, "invLockedBy", { title: lock.title })}</span>
        </p>
      )}

      {/* Покупка: цена — нетто за единицу; подсказка GWG только у штучных. */}
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <h2 className="mb-2 text-sm font-medium">{t(locale, "invSectionPurchase")}</h2>
        <Facts rows={purchase} />
        {view.valueClass && (
          <p className="mt-2 rounded-xl bg-muted px-3 py-2 text-xs text-muted-foreground">
            {t(locale, INV_VALUE_CLASS_KEY[view.valueClass])} {t(locale, "invGwgOnlyHint")}
          </p>
        )}
        <div className="mt-3">
          <ItemFiles
            itemId={item.id}
            orgId={session.organization.id}
            hasPhoto={Boolean(item.photo_path)}
            receiptUrl={receiptUrl}
            hasReceipt={Boolean(item.receipt_path)}
            canEdit={canEdit && !disposed}
          />
        </div>
      </section>

      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <h2 className="mb-2 text-sm font-medium">{t(locale, "invSectionDetails")}</h2>
        <div className="sm:flex sm:items-start sm:gap-4">
          <div className="min-w-0 flex-1">
            <Facts rows={details} />
            {item.note && <p className="mt-2 whitespace-pre-line text-sm text-muted-foreground">{item.note}</p>}
          </div>
          {/* QR — тот же, что на наклейке (спек § 8): короткая ссылка /I/<код> (235), код мелко под ним. */}
          <div className="mt-3 flex items-center gap-3 sm:mt-0 sm:w-36 sm:flex-col sm:items-center sm:text-center">
            <svg
              viewBox={`-2 -2 ${qr.size + 4} ${qr.size + 4}`}
              className="size-24 shrink-0 rounded-lg"
              role="img"
              aria-label={tFormat(locale, "invCardQrAlt", { n: item.inventory_number })}
              shapeRendering="crispEdges"
            >
              <rect x={-2} y={-2} width={qr.size + 4} height={qr.size + 4} fill="#fff" />
              <path d={qr.d} fill="#000" />
            </svg>
            <div>
              <p className="font-mono text-xs tracking-wider text-muted-foreground">{item.qr_code}</p>
              <p className="text-xs text-muted-foreground">{t(locale, "invCardQrHint")}</p>
            </div>
          </div>
        </div>
      </section>

      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <h2 className="mb-1 text-sm font-medium">{t(locale, "invJournal")}</h2>
        <ItemJournal events={view.events} kind={item.kind} unit={item.unit} locale={locale} quantityHidden={view.quantityHidden} />
      </section>

      {/* Передача в связанную фирму — адрес ?transfer=1. Открытая панель не гаснет, когда
          передача списала вещь: на ней ещё кнопка печати наклейки. Вещь в открытой Inventur
          (`lock`) панель не открывает: остаток там скрыт слепым счётом. */}
      {canEdit && !lock && transferOptions.length > 0 && sp.transfer === "1" && (
        <TransferSheet
          kind="inventory_item"
          id={item.id}
          name={`${item.inventory_number} · ${item.name}`}
          fromName={session.company?.name ?? session.organization.name}
          targets={transferOptions}
          basePath={base}
          listPath="/inventory"
          item={{ kind: item.kind, unit: item.unit, quantity: view.quantityHidden ? null : (item.quantity ?? 0) }}
        />
      )}
      {sheet && (
        <CardSheet title={sheetTitle[sheet]} basePath={base}>
          {sheet === "move" && (
            <MoveDialog
              itemId={item.id}
              basePath={base}
              places={activePlaces}
              currentPlaceId={item.place_id}
              currentDetail={item.place_detail}
            />
          )}
          {(sheet === "in" || sheet === "out" || sheet === "correct") && (
            <BookDialog
              itemId={item.id}
              basePath={base}
              initialKind={sheet}
              quantity={item.quantity ?? 0}
              unit={item.unit}
            />
          )}
          {(sheet === "missing" || sheet === "found") && (
            <MissingDialog itemId={item.id} basePath={base} missing={sheet === "missing"} />
          )}
          {sheet === "dispose" && <DisposeDialog itemId={item.id} basePath={base} />}
          {sheet === "relocate" && <RelocateDialog itemId={item.id} targets={relocate} />}
          {sheet === "restore" && (
            <RestoreDialog
              itemId={item.id}
              basePath={base}
              placeArchived={Boolean(view.place?.archived_at)}
              places={activePlaces}
            />
          )}
        </CardSheet>
      )}
    </div>
  );
}

/** Подпись — значение; пустые строки не показываем. */
function Facts({ rows }: { rows: [string, string][] }) {
  const filled = rows.filter(([, v]) => v);
  if (!filled.length) return <p className="text-sm text-muted-foreground">—</p>;
  return (
    <dl className="divide-y divide-border text-sm">
      {filled.map(([k, v]) => (
        <div key={k} className="flex items-baseline justify-between gap-3 py-1.5">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="min-w-0 text-right break-words">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
