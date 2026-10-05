"use client";

// Форма регистрации в Anbieterverzeichnis. Каждая смена статуса пишется в журнал
// (ma_registration_events, 209). Дата временного разрешения — необязательна:
// без неё действует общий срок правила (31.03.2027, Vfg. 42/2026).
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Checkbox, Input, Label } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { formatDate } from "@/lib/i18n/datetime";
import { saveMaRegistration } from "@/lib/actions/marktzugang";

type Initial = {
  bnetza_status: string;
  bnetza_applied_on: string;
  bnetza_stammnummer: string;
  bnetza_registered_on: string;
  bnetza_provisional_until: string;
  bnetza_note: string;
  bnetza_route: string;
  elster_ready: boolean;
  bnetza_customer_reported_on: string;
};

const STATUSES: [string, string][] = [
  ["unknown", "maRegStUnknown"],
  ["not_submitted", "maRegStNotSubmitted"],
  ["submitted", "maRegStSubmitted"],
  ["provisional", "maRegStProvisional"],
  ["registered", "maRegStRegistered"],
  ["rejected", "maRegStRejected"],
];

export function MaRegistrationForm({
  initial,
  canEdit,
  kapitalgesellschaft,
  defaultProvisionalUntil,
  clients,
}: {
  initial: Initial;
  canEdit: boolean;
  kapitalgesellschaft: boolean;
  defaultProvisionalUntil: string;
  /** Auftraggeber из данных фирмы — их и сообщают в BNetzA; здесь только дата сообщения. */
  clients: string[];
}) {
  const { t, tf, tError, locale } = useI18n();
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const set = (k: keyof Initial, value: string | boolean) => {
    setSaved(false);
    setV((prev) => ({ ...prev, [k]: value }));
  };
  // У поля даты на iPhone нет «стереть»: открыли календарь — дата встала, и пустым
  // поле уже не оставить (05.10, пилотная фирма). Кнопка под заполненной датой.
  const clearDate = (k: "bnetza_applied_on" | "bnetza_registered_on" | "bnetza_provisional_until" | "bnetza_customer_reported_on") =>
    canEdit && v[k] ? (
      <button type="button" className="mt-0.5 text-xs font-medium text-accent hover:underline" onClick={() => set(k, "")}>
        {t("clear")}
      </button>
    ) : null;
  const filed = v.bnetza_status === "submitted" || v.bnetza_status === "provisional" || v.bnetza_status === "registered";

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          try {
            await saveMaRegistration({
              ...v,
              bnetza_applied_on: v.bnetza_applied_on || null,
              bnetza_registered_on: v.bnetza_registered_on || null,
              bnetza_provisional_until: v.bnetza_provisional_until || null,
              bnetza_customer_reported_on: v.bnetza_customer_reported_on || null,
              bnetza_route: v.bnetza_route || null,
            });
            setSaved(true);
            router.refresh();
          } catch (err) {
            setError(tError(errorCode(err) ?? "error"));
          }
        });
      }}
    >
      <fieldset disabled={!canEdit || pending} className="min-w-0 space-y-3">
        {/* Где ты с заявкой — кнопками, как в макете; «не указано» = ни одна не выбрана. */}
        <div>
          <p className="mb-1 text-sm font-medium">{t("maRegWhere")}</p>
          <div role="radiogroup" aria-label={t("maRegWhere")} className="grid grid-cols-2 gap-2 sm:grid-cols-5 [&>*]:min-w-0">
            {STATUSES.filter(([value]) => value !== "unknown").map(([value, key]) => {
              const on = v.bnetza_status === value;
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => set("bnetza_status", on ? "unknown" : value)}
                  className={`min-h-11 rounded-xl border px-2 text-sm font-medium ${
                    on ? "border-accent bg-accent/10 text-foreground" : "border-border text-muted-foreground hover:bg-muted"
                  }`}
                >
                  {t(key)}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <p className="mb-1 text-sm font-medium">{t("maRouteTitle")}</p>
          <div className="grid gap-2 sm:grid-cols-2 [&>*]:min-w-0">
            {(["documents", "license"] as const).map((r) => (
              <label
                key={r}
                className={`flex cursor-pointer items-start gap-2 rounded-xl border p-3 text-sm ${
                  (v.bnetza_route || "documents") === r ? "border-accent bg-accent/5" : "border-border"
                }`}
              >
                <input
                  type="radio"
                  name="bnetza_route"
                  className="mt-0.5"
                  checked={(v.bnetza_route || "documents") === r}
                  onChange={() => set("bnetza_route", r)}
                />
                <span>
                  <span className="block font-medium">{t(r === "documents" ? "maRouteDocuments" : "maRouteLicense")}</span>
                  <span className="block text-xs text-muted-foreground">
                    {t(r === "documents" ? "maRouteDocumentsHint" : "maRouteLicenseHint")}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </div>

        <Checkbox
          label={t(kapitalgesellschaft ? "maElsterReady" : "maBundIdReady")}
          checked={v.elster_ready}
          onChange={(e) => set("elster_ready", e.target.checked)}
        />

        <div className="grid grid-cols-2 gap-2 [&>*]:min-w-0">
          <div>
            <Label htmlFor="bnetza_applied_on">{t("maAppliedOn")}</Label>
            <Input id="bnetza_applied_on" type="date" value={v.bnetza_applied_on} onChange={(e) => set("bnetza_applied_on", e.target.value)} />
            {clearDate("bnetza_applied_on")}
          </div>
          <div>
            <Label htmlFor="bnetza_stammnummer">{t("maStammnummer")}</Label>
            <Input id="bnetza_stammnummer" value={v.bnetza_stammnummer} onChange={(e) => set("bnetza_stammnummer", e.target.value)} />
          </div>
        </div>

        {v.bnetza_status === "provisional" && (
          <div>
            <Label htmlFor="bnetza_provisional_until">{t("maProvisionalUntil")}</Label>
            <Input
              id="bnetza_provisional_until"
              type="date"
              value={v.bnetza_provisional_until}
              onChange={(e) => set("bnetza_provisional_until", e.target.value)}
            />
            {clearDate("bnetza_provisional_until")}
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {tf("maProvisionalDefaultHint", { date: formatDate(defaultProvisionalUntil, null, locale) })}
            </p>
          </div>
        )}
        {v.bnetza_status === "registered" && (
          <div>
            <Label htmlFor="bnetza_registered_on">{t("maRegisteredOn")}</Label>
            <Input id="bnetza_registered_on" type="date" value={v.bnetza_registered_on} onChange={(e) => set("bnetza_registered_on", e.target.value)} />
            {clearDate("bnetza_registered_on")}
          </div>
        )}
        {filed && (
          <div>
            <Label htmlFor="bnetza_customer_reported_on">{t("maCustomerReportedOn")}</Label>
            <Input
              id="bnetza_customer_reported_on"
              type="date"
              value={v.bnetza_customer_reported_on}
              onChange={(e) => set("bnetza_customer_reported_on", e.target.value)}
            />
            {clearDate("bnetza_customer_reported_on")}
            <p className="mt-0.5 text-[11px] text-muted-foreground">{t("maCustomerReportedHint")}</p>
            {/* Самих заказчиков здесь не вписывают (05.10: поле с датой читали как «кого
                сообщили» и ставили сегодняшнее число) — показываем, кто записан в данных
                фирмы, и ведём туда, где список правится. */}
            <p className="mt-1 text-[11px] text-muted-foreground">
              {clients.length > 0 ? tf("maCustomerReportedClients", { list: clients.join(", ") }) : t("maCustomerReportedNoClients")}{" "}
              <Link prefetch={false} href="/marktzugang/profile#ma-clients" className="font-medium text-accent hover:underline">
                {t("maCustomerReportedEdit")} →
              </Link>
            </p>
          </div>
        )}
        <div>
          <Label htmlFor="bnetza_note">{t("maRegNote")}</Label>
          <Input id="bnetza_note" value={v.bnetza_note} onChange={(e) => set("bnetza_note", e.target.value)} />
        </div>
        {canEdit && (
          <Button type="submit" variant="secondary" className="w-full" loading={pending}>
            {t("save")}
          </Button>
        )}
        {saved && <p className="text-xs text-success">{t("maSaved")}</p>}
        {error && <p className="text-sm text-danger">{error}</p>}
      </fieldset>
    </form>
  );
}
