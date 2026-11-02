"use client";

import Link from "next/link";
import { AppIcon } from "@/components/ui/app-icon";
import { useState, useTransition } from "react";
import {
  setActiveOrg,
  requestSupportAccess,
  setOrgKepgeo,
  setOrgSecret,
  deleteOrgSecret,
  deleteOrganization,
  fuelResetPreview,
  recomputeAuditIncludingClosed,
  resetFuelData,
  setOwnerEmail,
  resendOwnerInvite,
  saveOrgSettings,
} from "@/lib/actions/platform";
import { CARRIER_PRESETS } from "@/lib/org/carriers";
import { useI18n } from "@/lib/i18n/context";
import { errorCode, reportActionError } from "@/lib/i18n/action-errors";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { usagePercent, usageStatus } from "@/lib/ai/usage";
import { tokenCostEur, totalTokenCostEur } from "@/lib/ai/cost";
import { billingOverview, referenceView } from "@/lib/billing/month-bill";
import { trialEndsAtFrom, validUntilForSave, validUntilFromIso } from "@/lib/billing/access";
import { Category } from "@/components/platform/category";
import { supportEntryState } from "@/lib/platform/support-request";
import { CredentialField } from "@/components/settings/credential-field";
import { AccessReasonDialog } from "@/components/platform/access-reason-dialog";
import { entryNeedsReason } from "@/lib/platform/support-request";
import {
  SubscriptionRow,
  initialSubForm,
  centsFromInput,
  formBillSub,
  type BillingData,
  type SubForm,
} from "@/components/platform/subscription-row";
import type { MaCompanyProfile, Subscription, SubscriptionCharge, SubscriptionStatus } from "@/types/database";
import { intlLocale } from "@/lib/i18n/datetime";
import { localToday } from "@/lib/i18n/local-date";

function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(n);
}

const inputCls = "min-h-9 rounded-lg border border-border bg-card px-2 text-sm";

// Статус подписки → ключ i18n + тон бейджа в компактной сводке карточки.
const SUB_STATUS_KEY: Record<SubscriptionStatus, string> = {
  trialing: "billingStatusTrialing",
  active: "billingStatusActive",
  read_only: "billingStatusReadOnly",
};
const SUB_STATUS_TONE: Record<SubscriptionStatus, string> = {
  trialing: "text-warning bg-warning/15",
  active: "text-success bg-success/15",
  read_only: "text-danger bg-danger/15",
};

export function OrgRow({
  org,
  depots = null,
  depotOf = null,
  requestPending,
  supportEnabled,
  vehicles,
  members,
  aiUsed,
  aiTokens,
  anthropicKeyMask,
  kepgeo = null,
  ownerEmail,
  isActive,
  isOwnOrg,
  subscription,
  billing = null,
  maProfile,
  charges,
  locale,
}: {
  org: {
    id: string;
    name: string;
    carrier: string | null;
    ai_monthly_limit: number;
    ai_token_limit: number;
    support_access_enabled: boolean;
    created_at: string;
    /** Пояс компании: «действует до» — дата включительно в нём. */
    timezone?: string | null;
  };
  /** Карточки локаций этой компании — рисуются внутри её карточки (дерево). */
  depots?: React.ReactNode[] | null;
  /** Депо (127): имя компании, под которой оно висит; null — сама компания. */
  depotOf?: string | null;
  /** Висит pending-запрос на наблюдение у КОМПАНИИ этой строки (любая её организация). */
  requestPending: boolean;
  /** Согласие на доступ провайдера у КОМПАНИИ (флаг головной организации, 127/128) —
   *  у строки локации её собственный флаг не значит ничего. */
  supportEnabled: boolean;
  vehicles: number;
  members: number;
  aiUsed: number;
  aiTokens: { input: number; output: number };
  /** Маска per-org ключа Anthropic; null — у орги нет своего ключа. */
  anthropicKeyMask: string | null;
  /** KEPgeo у компании (180): флаг платформы, есть ли ключ KEPgeo, живо ли подключение, какой провайдер стоит; null — депо. */
  kepgeo?: { enabled: boolean; hasKey: boolean; connected: boolean; provider: string | null } | null;
  ownerEmail: string;
  isActive: boolean;
  /** Админ сам состоит в этой организации — вход без причины/журнала. */
  isOwnOrg: boolean;
  /** Подписка орг (миграция 072); null — строки нет (grandfathered). */
  subscription: Subscription | null;
  /** Замеры парка за прошлый и текущий месяц (142/213); null — у локации своего счёта нет. */
  billing?: BillingData | null;
  /** Профиль компании Marktzugang (контакты/адрес, § 6 PostG); null — не заполнена. */
  maProfile: MaCompanyProfile | null;
  /** История списаний орг (миграция 073). */
  charges: SubscriptionCharge[];
  locale: string;
}) {
  const { t, tError } = useI18n();
  const [pending, start] = useTransition();
  const { confirm, dialog: confirmDialog } = useConfirm();

  // Обнуление топлива: галочка про счета и строка отчёта под кнопкой.
  const [wipeInvoices, setWipeInvoices] = useState(false);
  const [resetMsg, setResetMsg] = useState<string | null>(null);
  const [recomputeMsg, setRecomputeMsg] = useState<string | null>(null);
  /** Подстановка в строку словаря: в клиенте tFormat не берём, локаль тут не знаем. */
  const fill = (s: string, vals: Record<string, string | number>) =>
    Object.entries(vals).reduce((acc, [k, v]) => acc.replace(`{${k}}`, String(v)), s);

  // Единое состояние всех полей-настроек — сохраняются одной кнопкой снизу.
  // Лимита по машинам нет: счёт растёт вместе с парком, а не упирается в потолок.
  const [carrier, setCarrier] = useState(org.carrier ?? "");
  const [kepgeoKey, setKepgeoKey] = useState("");
  const [aiLimit, setAiLimit] = useState(String(org.ai_monthly_limit));
  const [aiTokenLimit, setAiTokenLimit] = useState(String(org.ai_token_limit));
  const [subForm, setSubForm] = useState<SubForm>(() => initialSubForm(subscription, org.timezone));
  const [subDirty, setSubDirty] = useState(false);
  const [saved, setSaved] = useState(false);
  const updateSub = (patch: Partial<SubForm>) => {
    setSubForm((f) => {
      const next = { ...f, ...patch };
      // «Пробный» подтягивает конец триала со дня СОЗДАНИЯ орги (created_at + 30д),
      // если дата не задана вручную, и убирает дату оплаченного периода (у триала её нет).
      if (patch.status === "trialing") {
        if (!next.trialEnds) {
          next.trialEnds = validUntilFromIso(trialEndsAtFrom(org.created_at), org.timezone);
        }
        next.periodEnd = "";
      }
      return next;
    });
    setSubDirty(true);
    setSaved(false);
  };

  // Отдельные действия (не поля): секрет-ключ, диалоги входа/поддержки.
  const [orgKey, setOrgKey] = useState("");
  const [inviteResent, setInviteResent] = useState(false);
  const [inviteError, setInviteError] = useState("");
  // Статуса приглашения на платформенной странице нет, кнопка видна всегда.
  // Владельцу, который приглашение уже принял, GoTrue ответит emailExists —
  // это не ошибка, а подсказка «пусть жмёт „Забыли пароль?“ на входе».
  const [inviteHint, setInviteHint] = useState("");
  const [dialog, setDialog] = useState<null | "enter" | "request">(null);
  const [requested, setRequested] = useState(false);
  const entry = supportEntryState({
    isOwnOrg,
    supportEnabled,
    requestPending: requestPending || requested,
  });

  const aiStatus = usageStatus(aiUsed, org.ai_monthly_limit);
  const aiBarColor =
    aiStatus === "blocked" ? "bg-danger" : aiStatus === "warning" ? "bg-warning" : "bg-success";
  const tokensUsed = aiTokens.input + aiTokens.output;
  const tokenStatus = usageStatus(tokensUsed, org.ai_token_limit);
  const tokenBarColor =
    tokenStatus === "blocked" ? "bg-danger" : tokenStatus === "warning" ? "bg-warning" : "bg-success";

  // Оценка стоимости токенов (для владельца — прикинуть расход в €).
  const eur = (n: number) =>
    n.toLocaleString(locale, {
      style: "currency",
      currency: "EUR",
      maximumFractionDigits: n < 10 ? 2 : 0,
    });
  // Лимит оцениваем по фактической доле выхода орг, если расход уже есть.
  const outputShare = tokensUsed > 0 ? aiTokens.output / tokensUsed : undefined;
  const limitCostEur = totalTokenCostEur(Number(aiTokenLimit) || 0, undefined, outputShare);
  const usedCostEur = tokenCostEur(aiTokens.input, aiTokens.output);

  // Цена/статус подписки для компактной сводки (те же данные, что в блоке подписки).
  const subBill = referenceView(billingOverview({
    sub: formBillSub(subscription, subForm),
    days: billing?.days ?? [],
    events: billing?.events ?? [],
    coupon: billing?.coupon ?? null,
    today: billing?.today ?? localToday(),
    now: new Date(),
    tz: billing?.tz ?? org.timezone,
    since: billing?.since ?? null,
  })).bill;
  const subEuro = (cents: number) =>
    (cents / 100).toLocaleString(locale, { style: "currency", currency: subscription?.currency ?? "EUR" });
  const fmtDate = (yyyyMmDd: string) =>
    new Date(`${yyyyMmDd}T00:00:00.000Z`).toLocaleDateString(intlLocale(locale), { timeZone: "UTC" });

  // Дата на бейдже — из СЕРВЕРНОЙ правды и по статусу: триал → конец триала,
  // активна → «действует до». read_only — без даты.
  const badgeStatus = subscription?.status ?? subForm.status;
  const badgeEndIso =
    badgeStatus === "trialing"
      ? subscription?.trial_ends_at
      : badgeStatus === "active"
        ? subscription?.current_period_end
        : null;
  // Последний ПОЛНЫЙ день доступа в поясе компании — как у клиента в «Подписке и счёте».
  const badgeEndDate = validUntilFromIso(badgeEndIso, org.timezone);

  // Полоска доступа: тон + подпись по состоянию входа в организацию.
  const accessTone =
    entry === "request"
      ? "border-danger/25 bg-danger/[.07]"
      : entry === "pending"
        ? "border-warning/30 bg-warning/[.07]"
        : "border-success/25 bg-success/[.07]";
  const accessDot =
    entry === "request" ? "bg-danger" : entry === "pending" ? "bg-warning" : "bg-success";
  const accessLabel =
    entry === "own"
      ? t("ownOrgBadge")
      : entry === "request"
        ? t("accessClosed")
        : entry === "pending"
          ? t("supportRequestPendingBadge")
          : t("accessOpen");

  function saveAll() {
    start(async () => {
      const r = await saveOrgSettings(org.id, {
        carrier,
        aiMonthlyLimit: Number(aiLimit) || 0,
        aiTokenLimit: Number(aiTokenLimit) || 0,
        subscription: subDirty && !depotOf
          ? {
              status: subForm.status,
              basePriceCents: centsFromInput(subForm.base),
              perVehiclePriceCents: centsFromInput(subForm.perVehicle),
              // Дата — день включительно; нетронутое поле сохраняет момент как есть.
              trialEndsAt: validUntilForSave(subForm.trialEnds, subscription?.trial_ends_at, org.timezone),
              currentPeriodEnd: validUntilForSave(subForm.periodEnd, subscription?.current_period_end, org.timezone),
              manualDiscountKind: subForm.discKind || null,
              manualDiscountValue: subForm.discKind ? Number(subForm.discValue) || 0 : null,
            }
          : null,
      });
      if (!r.ok) {
        alert(tError(r.error));
        return;
      }
      // subForm уже = сохранённым значениям; НЕ ресинкаем из устаревшего пропа
      // (revalidatePath обновит subscription → бейдж покажет серверную правду).
      setSubDirty(false);
      setSaved(true);
    });
  }

  const carrierListId = `carrier-presets-${org.id}`;

  return (
    <details
      className={`group/card rounded-2xl bg-card shadow-sm ${isActive ? "ring-1 ring-amber-500/50" : ""}`}
      {...(isActive ? { open: true } : {})}
    >
      {/* ── Компактная сводка: статус подписки + инфо о компании ── */}
      <summary className="flex cursor-pointer list-none items-center gap-3 p-4 [&::-webkit-details-marker]:hidden">
        <div className="min-w-0 flex-1 space-y-1.5">
          <p className="flex flex-wrap items-center gap-1.5 font-semibold">
            {isActive && <span className="text-amber-500">●</span>}
            <span className="truncate">{depotOf ? `↳ ${org.name}` : org.name}</span>
            {org.carrier && (
              <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                {org.carrier}
              </span>
            )}
            {isOwnOrg && (
              <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-medium text-accent">
                {t("ownOrgBadge")}
              </span>
            )}
          </p>
          {/* Подписка живёт на компании. У локации её нет — и бейджа тоже: иначе
              пустая форма показывала бы «Пробный период», которого не существует. */}
          {depotOf ? (
            <p className="text-xs text-muted-foreground">{t("subOnCompany")}</p>
          ) : (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${SUB_STATUS_TONE[badgeStatus]}`}>
                {t(SUB_STATUS_KEY[badgeStatus])}
                {subDirty && (
                  <span className="ml-1 opacity-70" title={t("unsavedChanges")}>
                    • {t("changed")}
                  </span>
                )}
              </span>
              <span className="tabular-nums text-muted-foreground">
                {badgeEndDate && `${t("subValidUntil").replace("{date}", fmtDate(badgeEndDate))} · `}
                {subBill.price ? `≈ ${subEuro(subBill.price.netCents)}` : "—"}
              </span>
            </div>
          )}
          <p className="flex items-center gap-3 text-xs tabular-nums text-muted-foreground">
            <span><AppIcon name="truck" className="inline size-3.5 -translate-y-px" /> {vehicles}</span>
            <span><AppIcon name="users" className="inline size-3.5 -translate-y-px" /> {members}</span>
            {depots && depots.length > 0 && (
              <span>{t("depots")}: {depots.length}</span>
            )}
          </p>
        </div>
        <span className="shrink-0 text-[10px] text-muted-foreground transition group-open/card:rotate-180">▾</span>
      </summary>

      {/* ── Тело: доступ + категории + сохранить ── */}
      <div className="space-y-2.5 border-t border-border p-4">
        {/* Доступ к данным */}
        <div className={`flex flex-wrap items-center gap-2.5 rounded-xl border p-2.5 ${accessTone}`}>
          <span className={`size-2 shrink-0 rounded-full ${accessDot}`} />
          <span className="text-sm font-medium">{accessLabel}</span>
          <span className="grow" />
          {entry !== "pending" && (
            <button
              type="button"
              disabled={pending || isActive}
              onClick={() => {
                // Причину спрашиваем только там, где она содержательна: когда
                // доступа нет и его надо запросить. При открытом доступе клиент
                // уже разрешил — входим сразу, как в свою организацию.
                if (!entryNeedsReason(entry)) {
                  start(async () => {
                    const r = await setActiveOrg(org.id, "");
                    if (!r.ok) alert(tError(r.error));
                  });
                  return;
                }
                setDialog(entry);
              }}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-medium disabled:opacity-50 ${
                entry === "request"
                  ? "border border-warning/40 text-foreground"
                  : "bg-accent text-accent-foreground"
              }`}
            >
              {entry === "request" ? t("requestSupportAccessBtn") : t("enterAsOrg")}
            </button>
          )}
        </div>

        {/* Подписка — на компании: у депо её нет (127/128). */}
        {!depotOf && (
          <SubscriptionRow
            orgId={org.id}
            subscription={subscription}
            charges={charges}
            locale={locale}
            form={subForm}
            billing={billing}
            onChange={updateSub}
          />
        )}

        {/* Локации компании — деревом внутри её карточки, а не рядом списком. */}
        {depots && depots.length > 0 && (
          <div className="space-y-2 border-l-2 border-border pl-3">
            <p className="text-xs font-medium text-muted-foreground">
              {t("depots")} · {depots.length}
            </p>
            {depots}
          </div>
        )}

        {/* Лимиты и ИИ */}
        <Category
          icon="sparkles"
          label={t("catLimitsAi")}
          summary={<span className="tabular-nums">≈{eur(limitCostEur)}</span>}
        >
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs text-muted-foreground"><AppIcon name="sparkles" className="inline size-3.5 -translate-y-px" /> {t("aiMonthlyLimit")}</label>
              <span className="text-xs tabular-nums text-muted-foreground">{aiUsed}/{org.ai_monthly_limit}</span>
              <span className="h-1 w-20 overflow-hidden rounded-full bg-border">
                <span className={`block h-full ${aiBarColor}`} style={{ width: `${usagePercent(aiUsed, org.ai_monthly_limit)}%` }} />
              </span>
              <input
                type="number"
                min={0}
                value={aiLimit}
                onChange={(e) => { setAiLimit(e.target.value); setSaved(false); }}
                className={`${inputCls} w-20`}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs text-muted-foreground"><AppIcon name="chart" className="inline size-3.5 -translate-y-px" /> {t("aiTokensMonth")}</label>
              <span className="text-xs tabular-nums text-muted-foreground">
                {fmtTokens(tokensUsed)}/{fmtTokens(org.ai_token_limit)}
                {tokensUsed > 0 && (
                  <> (↓{fmtTokens(aiTokens.input)} ↑{fmtTokens(aiTokens.output)} · ≈{eur(usedCostEur)})</>
                )}
              </span>
              <span className="h-1 w-20 overflow-hidden rounded-full bg-border">
                <span className={`block h-full ${tokenBarColor}`} style={{ width: `${usagePercent(tokensUsed, org.ai_token_limit)}%` }} />
              </span>
              <input
                type="number"
                min={0}
                step={100000}
                value={aiTokenLimit}
                onChange={(e) => { setAiTokenLimit(e.target.value); setSaved(false); }}
                className={`${inputCls} w-28`}
              />
              <span className="text-xs tabular-nums text-muted-foreground" title={t("aiCostEstimateHint")}>
                (≈{eur(limitCostEur)})
              </span>
            </div>
          </div>
        </Category>

        {/* Компания и владелец */}
        <Category
          icon="settings"
          label={t("catCompanyOwner")}
          summary={`${carrier || "—"}${ownerEmail ? ` · ${ownerEmail}` : ""}`}
        >
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <label className="shrink-0 text-xs text-muted-foreground"><AppIcon name="truck" className="inline size-3.5 -translate-y-px" /> {t("carrier")}</label>
              <input
                list={carrierListId}
                value={carrier}
                onChange={(e) => { setCarrier(e.target.value); setSaved(false); }}
                maxLength={40}
                placeholder="Auftraggeber"
                title={t("carrierHint")}
                className={`${inputCls} w-28`}
              />
              <datalist id={carrierListId}>
                {CARRIER_PRESETS.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>
            {ownerEmail && (
              <div className="space-y-2 border-t border-border pt-3">
                <p className="text-xs font-medium text-muted-foreground"><AppIcon name="user" className="inline size-3 -translate-y-px" /> {t("owner")}</p>
                <CredentialField
                  label={t("accountEmail")}
                  type="email"
                  initial={ownerEmail}
                  action={(v) => setOwnerEmail(org.id, v)}
                />
                <button
                  type="button"
                  disabled={pending || inviteResent}
                  onClick={() => {
                    setInviteError("");
                    setInviteHint("");
                    start(async () => {
                      const r = await resendOwnerInvite(org.id);
                      if (r.ok) setInviteResent(true);
                      else if (r.error === "emailExists") setInviteHint(t("forgotPasswordSelfHint"));
                      else setInviteError(t(reportActionError(r.error)));
                    });
                  }}
                  className="min-h-9 rounded-lg border border-border px-3 text-xs disabled:opacity-50"
                >
                  <AppIcon name="key" className="inline size-3.5 -translate-y-px" />{" "}
                  {inviteResent ? `✓ ${t("inviteResent")}` : t("resendInvite")}
                </button>
                {inviteHint && <p className="text-xs text-muted-foreground">{inviteHint}</p>}
                {inviteError && <p className="text-xs text-danger">{inviteError}</p>}
              </div>
            )}
          </div>
        </Category>

        {/* Информация о компании (профиль Marktzugang) — только чтение, чтобы связаться */}
        <Category
          icon="user"
          label={t("catCompanyInfo")}
          summary={maProfile?.contact_name || maProfile?.city || "—"}
        >
          {(() => {
            const p = maProfile;
            const has =
              p &&
              (p.contact_name || p.contact_phone || p.contact_email || p.street ||
                p.legal_form || p.homepage || p.hr_number || p.clients.length > 0);
            if (!has) {
              return <p className="text-xs text-muted-foreground">{t("companyInfoEmpty")}</p>;
            }
            const tel = p.contact_phone.replace(/[^\d+]/g, "");
            const site = /^https?:\/\//.test(p.homepage) ? p.homepage : `https://${p.homepage}`;
            const address = [p.street, [p.postal_code, p.city].filter(Boolean).join(" ")]
              .filter(Boolean)
              .join(", ");
            return (
              <div className="space-y-3 text-sm">
                {(p.contact_name || p.contact_phone || p.contact_email) && (
                  <div className="space-y-1">
                    {p.contact_name && (
                      <p className="font-medium">
                        <AppIcon name="user" className="inline size-3.5 -translate-y-px" /> {p.contact_name}
                        {p.contact_function && (
                          <span className="text-muted-foreground"> · {p.contact_function}</span>
                        )}
                      </p>
                    )}
                    {p.contact_phone && (
                      <a href={`tel:${tel}`} className="block font-medium text-accent hover:underline">
                        {p.contact_phone}
                      </a>
                    )}
                    {p.contact_email && (
                      <a
                        href={`mailto:${p.contact_email}`}
                        className="block break-all text-accent hover:underline"
                      >
                        {p.contact_email}
                      </a>
                    )}
                  </div>
                )}
                {address && <p className="text-xs text-muted-foreground">{address}</p>}
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                  {p.legal_form && (
                    <>
                      <dt className="text-muted-foreground">{t("maLegalForm")}</dt>
                      <dd>{p.legal_form}</dd>
                    </>
                  )}
                  {p.hr_number && (
                    <>
                      <dt className="text-muted-foreground">Handelsregister</dt>
                      <dd>
                        {p.hr_number}
                        {p.hr_court && ` · ${p.hr_court}`}
                      </dd>
                    </>
                  )}
                  {p.homepage && (
                    <>
                      <dt className="text-muted-foreground">{t("maHomepage")}</dt>
                      <dd>
                        <a
                          href={site}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="break-all text-accent hover:underline"
                        >
                          {p.homepage}
                        </a>
                      </dd>
                    </>
                  )}
                  {p.clients.length > 0 && (
                    <>
                      <dt className="text-muted-foreground">{t("maClients")}</dt>
                      <dd>{p.clients.join(", ")}</dd>
                    </>
                  )}
                </dl>
              </div>
            );
          })()}
        </Category>

        {/* Ключ ИИ (Anthropic): один на фирму, депо наследуют (решение владельца 02.11) —
            у локации поля нет, иначе ключ завели бы на депо, а код его там не ищет. */}
        {!depotOf && (
        <Category icon="key" label={t("orgAiKey")} summary={anthropicKeyMask ?? t("orgAiKeyShared")}>
          <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => e.preventDefault()}>
            {anthropicKeyMask ? (
              <>
                <span className="text-xs tabular-nums text-success">{anthropicKeyMask}</span>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => start(async () => {
                    const r = await deleteOrgSecret(org.id, "ANTHROPIC_API_KEY");
                    if (!r.ok) alert(tError(r.error));
                  })}
                  className="min-h-9 rounded-lg px-2 text-xs text-danger hover:underline disabled:opacity-50"
                >
                  {t("secretRemove")}
                </button>
              </>
            ) : (
              <span className="text-xs text-muted-foreground">{t("orgAiKeyShared")}</span>
            )}
            <input
              type="password"
              value={orgKey}
              onChange={(e) => setOrgKey(e.target.value)}
              placeholder={t("secretPlaceholder")}
              autoComplete="off"
              className="min-h-9 min-w-0 flex-1 rounded-lg border border-border bg-card px-2 text-sm"
            />
            <button
              type="button"
              disabled={pending || !orgKey.trim()}
              onClick={() => start(async () => {
                const r = await setOrgSecret(org.id, "ANTHROPIC_API_KEY", orgKey);
                if (!r.ok) alert(tError(r.error));
                else setOrgKey("");
              })}
              className="min-h-9 rounded-lg border border-border px-3 text-xs disabled:opacity-50"
            >
              {t("save")}
            </button>
          </form>
        </Category>
        )}

        {/* KEPgeo (180): включает платформа, фирме по одной. Только у компании:
            подключение живёт у неё, депо наследуют. Три состояния, не два:
            выключен / включён и подключён / включён, но фирма погасила
            подключение. Чужой провайдер (Reveal/Geotab) не перебивается молча. */}
        {kepgeo && (() => {
          const kgOn = kepgeo.enabled && kepgeo.connected;
          const kgPaused = kepgeo.enabled && !kepgeo.connected;
          const otherProvider = kepgeo.provider && kepgeo.provider !== "kepgeo" && kepgeo.provider !== "none" ? kepgeo.provider : null;
          const keyTyped = Boolean(kepgeoKey.trim());
          const canEnable = !pending && (keyTyped || (kepgeo.hasKey && !otherProvider));
          return (
          <Category
            icon="map"
            label={t("orgKepgeo")}
            summary={
              <span className={kgOn ? "text-success" : kgPaused ? "text-warning" : "text-muted-foreground"}>
                {kgOn ? t("orgKepgeoOn") : kgPaused ? t("orgKepgeoPaused") : t("orgKepgeoOff")}
              </span>
            }
          >
            <form className="space-y-2" onSubmit={(e) => e.preventDefault()}>
              {/* Этап H (26.09): комнату, ключ и трекеры ведёт хост-кабинет — ключ
                  руками больше не копируют. Ручной ввод остаётся резервным путём под
                  спойлером на случай недоступного Telematic. */}
              <p className="text-xs text-muted-foreground">
                {t("orgKepgeoHostHint")}{" "}
                <Link prefetch={false} href="/platform/kepgeo" className="text-accent hover:underline">
                  {t("orgKepgeoHostLink")}
                </Link>
              </p>
              {kepgeo.enabled && (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => start(async () => {
                    const r = await setOrgKepgeo(org.id, { enabled: false });
                    if (!r.ok) alert(tError(r.error));
                  })}
                  className="min-h-9 rounded-lg px-2 text-xs text-danger hover:underline disabled:opacity-50"
                >
                  {t("orgKepgeoDisable")}
                </button>
              )}
              <details className="rounded-lg border border-border bg-muted/30 p-2">
              <summary className="cursor-pointer text-xs text-muted-foreground">{t("orgKepgeoManualKey")}</summary>
              <div className="mt-2 space-y-2">
              <p className="text-xs text-muted-foreground">{t("orgKepgeoHint")}</p>
              {otherProvider && !kgOn && (
                <p className="text-xs text-warning">{fill(t("orgKepgeoOtherProvider"), { provider: otherProvider })}</p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {kepgeo.hasKey && !otherProvider && <span className="text-xs text-success">{t("orgKepgeoKeyKept")}</span>}
                <input
                  type="password"
                  value={kepgeoKey}
                  onChange={(e) => setKepgeoKey(e.target.value)}
                  placeholder={kepgeo.hasKey && !otherProvider ? t("orgKepgeoReplaceKey") : t("secretPlaceholder")}
                  autoComplete="off"
                  className="min-h-9 min-w-0 flex-1 rounded-lg border border-border bg-card px-2 text-sm"
                />
                <button
                  type="button"
                  disabled={!canEnable}
                  onClick={async () => {
                    // Замена чужого провайдера — только с подтверждением: его
                    // реквизиты стираются, и это надо сказать до нажатия.
                    if (otherProvider && !(await confirm(fill(t("orgKepgeoOtherProvider"), { provider: otherProvider })))) return;
                    start(async () => {
                      const r = await setOrgKepgeo(org.id, { enabled: true, apiKey: kepgeoKey, replace: Boolean(otherProvider) });
                      if (!r.ok) alert(tError(r.error));
                      else setKepgeoKey("");
                    });
                  }}
                  className="min-h-9 rounded-lg border border-border px-3 text-xs disabled:opacity-50"
                >
                  {otherProvider ? t("orgKepgeoReplace") : kgOn && !keyTyped ? t("save") : t("orgKepgeoEnable")}
                </button>
              </div>
              </div>
              </details>
            </form>
          </Category>
          );
        })()}

        {/* Опасная зона */}
        <Category icon="trash" label={t("catDangerZone")} danger>
          {/* Полный пересчёт аудита топлива «включая закрытые месяцы» (спек 2026-10-11,
              § 3.7) — единственный путь догнать закрытый месяц после тихо упавшего фонового
              прохода. В опасной зоне, потому что считает по НЫНЕШНИМ порогам и может открыть
              закрытые месяцы: это говорится до нажатия, а не после. Данные не удаляет —
              кнопка не красная. */}
          <div className="mb-3 flex flex-col gap-2 border-b border-border pb-3">
            <button
              type="button"
              disabled={pending}
              onClick={async () => {
                if (!(await confirm(fill(t("platFuelRecomputeConfirm"), { org: org.name })))) return;
                setRecomputeMsg(null);
                start(async () => {
                  // Результат читаем: проход мог записать часть находок и упасть на остальных —
                  // «готово» без чисел скрыло бы недосчитанный месяц.
                  // Гард и сеть бросают исключение (право сняли, сессия истекла): без catch кнопка
                  // молча отпускалась бы, и «ничего не произошло» читалось как «пересчитано».
                  try {
                    const r = await recomputeAuditIncludingClosed(org.id);
                    if (r.written === undefined) {
                      alert(tError(r.error ?? "error"));
                      return;
                    }
                    setRecomputeMsg(
                      fill(t(r.ok ? "platFuelRecomputeDone" : "platFuelRecomputePartial"), {
                        written: r.written, gone: r.gone ?? 0, failed: r.failed ?? 0,
                      }),
                    );
                  } catch (e) {
                    alert(tError(errorCode(e)));
                  }
                });
              }}
              className="min-h-9 self-start rounded-lg border border-border px-3 text-xs hover:bg-muted disabled:opacity-50"
            >
              <AppIcon name="fuel" className="inline size-3.5 -translate-y-px" /> {t("platFuelRecomputeBtn")}
            </button>
            {recomputeMsg && <p className="text-xs text-muted-foreground">{recomputeMsg}</p>}
          </div>
          {/* Обнулить данные по топливу — чистый лист для теста «считаем иначе».
              Числа тянем ПЕРЕД подтверждением: чужую фирму человек узнаёт именно
              по ним, а название он спишет глазами из той же строки, по которой и
              ошибся. Счета — отдельной галочкой: «хранятся бессрочно» (21.09,
              HGB), отменять это молча нельзя. */}
          <div className="mb-3 flex flex-col gap-2 border-b border-border pb-3">
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={wipeInvoices}
                disabled={pending}
                onChange={(e) => setWipeInvoices(e.target.checked)}
                className="size-3.5"
              />
              {t("fuelResetWithInvoices")}
            </label>
            <button
              type="button"
              disabled={pending}
              onClick={async () => {
                const p = await fuelResetPreview(org.id);
                if (!p.ok) {
                  alert(tError(p.error));
                  return;
                }
                const c = p.counts;
                const goes =
                  c.findings + c.transactions + c.statements + c.entries +
                  (wipeInvoices ? c.invoices + c.invoiceDocs : 0);
                // Нечего сносить — говорим об этом вместо пустого подтверждения
                // и пустой записи в журнале обнулений.
                if (goes === 0) {
                  setResetMsg(t("fuelResetEmpty"));
                  return;
                }
                // Топливо одно на фирму (230): на строке депо обнуляется вся его компания —
                // говорим это первой строкой, а не оставляем на догадку.
                const lines = [
                  ...(p.viaDepot !== null ? [fill(t("fuelResetViaDepot"), { depot: p.viaDepot, org: p.name })] : []),
                  fill(t("fuelResetConfirm"), {
                    org: p.name, tx: c.transactions, st: c.statements, fi: c.findings, en: c.entries,
                  }),
                  fill(t(wipeInvoices ? "fuelResetInvoicesGo" : "fuelResetInvoicesKept"), { n: c.invoices }),
                ];
                if (p.depots > 0) lines.push(fill(t("fuelResetDepots"), { n: p.depots }));
                if (!(await confirm(lines.join(" ")))) return;
                start(async () => {
                  // Результат читаем: отказ на середине оставляет фирму
                  // недочищенной, и человек должен это увидеть, а не гадать.
                  const r = await resetFuelData(org.id, { withInvoices: wipeInvoices });
                  if (!r.ok) {
                    alert(tError(r.error));
                    return;
                  }
                  const d = r.counts;
                  setResetMsg(
                    d
                      ? fill(t("fuelResetDone"), {
                          tx: d.transactions, st: d.statements, fi: d.findings, en: d.entries,
                        })
                      : t("fuelResetDone"),
                  );
                });
              }}
              className="min-h-9 self-start rounded-lg border border-danger/40 px-3 text-xs text-danger hover:bg-danger/10 disabled:opacity-50"
            >
              <AppIcon name="fuel" className="inline size-3.5 -translate-y-px" /> {t("fuelResetBtn")}
            </button>
            {resetMsg && <p className="text-xs text-muted-foreground">{resetMsg}</p>}
          </div>
          <button
            type="button"
            disabled={pending}
            onClick={async () => {
              // Депо уходят вместе с компанией (240): подтверждение называет их число.
              const n = depots?.length ?? 0;
              const text = n > 0 ? `${t("deleteOrgConfirm")} ${fill(t("deleteOrgWithDepots"), { n })}` : t("deleteOrgConfirm");
              if (!(await confirm(text))) return;
              start(async () => {
                // Результат читаем: отказ (внешний ключ, политика) без него был
                // молчаливым — человек подтвердил «удалить» и не узнал, что
                // ничего не произошло.
                const r = await deleteOrganization(org.id);
                if (r && !r.ok) alert(tError(r.error));
              });
            }}
            className="min-h-9 rounded-lg border border-danger/40 px-3 text-xs text-danger hover:bg-danger/10 disabled:opacity-50"
          >
            <AppIcon name="trash" className="inline size-3.5 -translate-y-px" /> {t("deleteOrg")}
          </button>
        </Category>

        {/* Одна общая кнопка сохранения всех полей */}
        <div className="flex items-center gap-3 pt-1">
          <button
            type="button"
            disabled={pending}
            onClick={saveAll}
            className="min-h-10 flex-1 rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground disabled:opacity-50"
          >
            {t("orgSaveAll")}
          </button>
          {saved && <span className="shrink-0 text-xs text-success"><AppIcon name="ok" className="inline size-3.5 -translate-y-px" /> {t("save")}</span>}
        </div>
      </div>

      {/* Диалоги (вне summary, чтобы клик по ним не сворачивал карточку) */}
      <AccessReasonDialog
        open={dialog !== null}
        onClose={() => setDialog(null)}
        onConfirm={(reason) => {
          const mode = dialog;
          setDialog(null);
          start(async () => {
            if (mode === "request") {
              const r = await requestSupportAccess(org.id, reason);
              if (!r.ok) {
                alert(tError(r.error));
              } else if (r.alreadyEnabled) {
                // Доступ уже включён клиентом — это не запрос, а сразу вход
                // (с той же причиной), а не «молчаливый» клик.
                const e = await setActiveOrg(org.id, reason);
                if (!e.ok) alert(tError(e.error));
              } else {
                setRequested(true);
              }
              return;
            }
            const r = await setActiveOrg(org.id, reason);
            if (!r.ok && r.error === "supportDisabledMsg") setDialog("request");
            else if (!r.ok) alert(tError(r.error));
          });
        }}
      />
      {confirmDialog}
    </details>
  );
}
