// src/app/(app)/marktzugang/profile/page.tsx — данные фирмы для Marktzugang
// (эталон для сверки документов, ТЗ § 3.1): правовая форма из закрытого набора
// (П15), номера (Betriebsnummer, Steuer-Nr., USt-ID, IHK, BG, PQ-KEP), «есть ли
// сотрудники» тремя значениями (П16), заказчики (от них зависят договорные
// списки), Geschäftsführer. Профиль — у компании (209). Регистрация BNetzA —
// на трекере BNetzA. Площадки (Betriebsstätten) — это локации (П14).
import Link from "next/link";
import { redirect, RedirectType } from "next/navigation";
import { LeaveForm } from "@/components/layout/leave-form";
import { FocusScreen } from "@/components/ui/focus-screen";
import { Checkbox, Input, Label, Select } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { MaNoAccess, MaReadOnlyNotice } from "@/components/marktzugang/read-only-notice";
import { MaDirectorsEditor } from "@/components/marktzugang/directors-editor";
import { maPageContext } from "@/lib/marktzugang/page-context";
import { hasClient } from "@/lib/marktzugang/trackers";
import { CARRIER_PRESETS } from "@/lib/org/carriers";
import { profileSuggestions } from "@/lib/marktzugang/profile-suggest";
import { saveMaProfile } from "@/lib/actions/marktzugang";
import { messagesFor, t, tFormat } from "@/lib/i18n/messages";
import { errorCode, translateActionError } from "@/lib/i18n/action-errors";
import type { MaLegalForm } from "@/types/database";
import type { Locale } from "@/lib/i18n/locales";

const LEGAL_FORMS: [MaLegalForm, string][] = [
  ["gmbh", "GmbH"],
  ["ug", "UG (haftungsbeschränkt)"],
  ["ag", "AG"],
  ["gmbh_co_kg", "GmbH & Co. KG"],
  ["kg", "KG"],
  ["ohg", "OHG"],
  ["gbr", "GbR"],
  ["ek", "e.K."],
  ["einzel", "Einzelunternehmen"],
  ["other", ""],
];

async function save(formData: FormData): Promise<null> {
  "use server";
  const s = (k: string) => String(formData.get(k) ?? "").trim();
  const known = formData.getAll("client_known").map(String);
  const other = s("clients_other")
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);
  // Отказ сервера — строкой над формой, а не панелью «что-то пошло не так»
  // с сырым кодом (QA 29.09, урок 25.09).
  let failed: string | null = null;
  try {
  await saveMaProfile({
    legal_form_code: s("legal_form_code"),
    hr_registered: formData.get("hr_registered") === "on",
    hr_number: s("hr_number"),
    hr_court: s("hr_court"),
    street: s("street"),
    postal_code: s("postal_code"),
    city: s("city"),
    homepage: s("homepage"),
    clients: [...known, ...other],
    contact_name: s("contact_name"),
    contact_function: s("contact_function"),
    contact_phone: s("contact_phone"),
    contact_email: s("contact_email"),
    betriebsnummer: s("betriebsnummer"),
    steuernummer: s("steuernummer"),
    ust_id: s("ust_id"),
    ihk_ident: s("ihk_ident"),
    bg_number: s("bg_number"),
    pq_reg_nr: s("pq_reg_nr"),
    pq_next_check_on: s("pq_next_check_on") || null,
    has_employees: s("has_employees"),
    legal_name: s("legal_name"),
    extra_betriebsnummern: s("extra_betriebsnummern")
      .split(/[,;\s]+/)
      .map((v) => v.trim())
      .filter(Boolean),
  });
  } catch (e) {
    failed = errorCode(e) ?? "error";
  }
  // Отказ — тот же экран с причиной, заменой адреса (иначе в истории два экрана профиля).
  if (failed) redirect(`/marktzugang/profile?err=${encodeURIComponent(failed)}`, RedirectType.replace);
  // Сохранили — экран закрывает форма шагом назад (`LeaveForm`). redirect здесь был push:
  // «Назад» из Marktzugang снова открывал профиль (17.10).
  return null;
}

function Field({
  id,
  label,
  value,
  suggest,
  locale,
  ...rest
}: { id: string; label: string; value: string; suggest?: string; locale?: Locale } & React.InputHTMLAttributes<HTMLInputElement>) {
  // Подсказка из документа — плейсхолдером и строкой, не значением: иначе любое
  // «Сохранить» молча записало бы распознанное ИИ (QA этапа 4).
  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} name={id} defaultValue={value} {...rest} placeholder={suggest ?? rest.placeholder} />
      {suggest && locale && <p className="mt-1 text-[11px] text-muted-foreground">{tFormat(locale, "maProfileLegalNameSuggest", { name: suggest })}</p>}
    </div>
  );
}

export default async function MaProfilePage({ searchParams }: { searchParams: Promise<{ err?: string }> }) {
  const { err } = await searchParams;
  const { session, locale, state, canEdit, editElsewhere } = await maPageContext();
  const errText = err ? (translateActionError(messagesFor(locale), err) ?? t(locale, "error")) : null;
  if (!state.rights.canRead) return <MaNoAccess locale={locale} />;
  const p = state.profile;
  // Заказчики — галочками из пресетов перевозчиков, прочие — текстом. Любой
  // заказчик включает список «Unterlagen Auftraggeber» (решение владельца 18.10).
  const clientCodes = CARRIER_PRESETS.map((c) => c.toUpperCase());
  const clients = (p?.clients ?? []).map((c) => c.toUpperCase());
  // Прежний текст «GLS Germany» — это тот же заказчик: галочка стоит, в «другие» не идёт.
  const otherClients = clients.filter((c) => !clientCodes.some((code) => hasClient([c], code)));
  // Пустые поля — подсказки из подтверждённых документов (PQ-KEP-Bescheinigung,
  // HRA, IHK, справки касс): впишет человек, сверив со сканом (этап 7).
  const sug = profileSuggestions(state.documents, p);
  const suggestion = sug.legal_name ?? null;

  return (
    <FocusScreen title={t(locale, "maProfileTitle")} subtitle={session.company?.name}>
      <MaReadOnlyNotice session={session} locale={locale} canEdit={canEdit} editElsewhere={editElsewhere} />
      {errText && (
        <p role="alert" className="rounded-2xl border border-danger/40 bg-danger/10 p-3 text-sm text-danger">
          {errText}
        </p>
      )}
      <LeaveForm action={save} back="/marktzugang" className="rounded-2xl bg-card p-4 shadow-sm">
        <fieldset disabled={!canEdit} className="min-w-0 space-y-3">
          <p className="text-xs text-muted-foreground">{t(locale, "maProfileHint")}</p>
          <div>
            {/* Подсказка — текстом, не значением: иначе любое «Сохранить» молча записало бы её (QA этапа 4). */}
            <Field id="legal_name" label={t(locale, "maProfileLegalName")} value={p?.legal_name ?? ""} placeholder={suggestion ?? ""} maxLength={200} />
            <p className="mt-1 text-[11px] text-muted-foreground">
              {suggestion ? tFormat(locale, "maProfileLegalNameSuggest", { name: suggestion }) : t(locale, "maProfileLegalNameHint")}
            </p>
          </div>
          <div>
            <Label htmlFor="legal_form_code">{t(locale, "maLegalForm")}</Label>
            <Select id="legal_form_code" name="legal_form_code" defaultValue={p?.legal_form_code ?? ""}>
              <option value="">{t(locale, "maNotSpecified")}</option>
              {LEGAL_FORMS.map(([code, label]) => (
                <option key={code} value={code}>
                  {/* «—» читалось как «не указано» (QA 29.09, J4). */}
                  {code === "other" ? t(locale, "maLegalFormOther") : label}
                </option>
              ))}
            </Select>
            {!p?.legal_form_code && p?.legal_form && (
              <p className="mt-1 text-[11px] text-muted-foreground">
                {t(locale, "maLegalFormWas")}: {p.legal_form}
              </p>
            )}
          </div>
          <Checkbox name="hr_registered" label={t(locale, "maHrRegistered")} defaultChecked={p?.hr_registered ?? false} />
          <div className="grid grid-cols-2 gap-2">
            <Field id="hr_number" suggest={sug.hr_number} locale={locale} label={t(locale, "maHrNumber")} value={p?.hr_number ?? ""} placeholder="HRB 12345" />
            <Field id="hr_court" label={t(locale, "maHrCourt")} value={p?.hr_court ?? ""} />
          </div>
          <Field id="street" label={t(locale, "maStreet")} value={p?.street ?? ""} />
          <div className="grid grid-cols-2 gap-2">
            <Field id="postal_code" label={t(locale, "maPostalCode")} value={p?.postal_code ?? ""} inputMode="numeric" />
            <Field id="city" label={t(locale, "maCity")} value={p?.city ?? ""} />
          </div>

          <p className="pt-2 text-sm font-semibold">{t(locale, "maNumbersTitle")}</p>
          <div className="grid grid-cols-2 gap-2">
            <Field id="betriebsnummer" suggest={sug.betriebsnummer} locale={locale} label="Betriebsnummer" value={p?.betriebsnummer ?? ""} inputMode="numeric" pattern="[0-9 ]{8,10}" placeholder="12345678" title="12345678" />
            <Field id="steuernummer" label="Steuernummer" value={p?.steuernummer ?? ""} />
            <div className="col-span-2">
              <Field
                id="extra_betriebsnummern"
                label={t(locale, "maProfileExtraBn")}
                value={(p?.extra_betriebsnummern ?? []).join(", ")}
                inputMode="numeric"
                placeholder="12345678, 87654321"
              />
              <p className="mt-1 text-[11px] text-muted-foreground">{t(locale, "maProfileExtraBnHint")}</p>
            </div>
            <Field
              id="ust_id"
              label="USt-IdNr."
              value={p?.ust_id ?? ""}
              placeholder="DE123456789"
              pattern="[Dd][Ee] ?[0-9]{3} ?[0-9]{3} ?[0-9]{3}"
              title="DE123456789"
            />
            <Field id="ihk_ident" suggest={sug.ihk_ident} locale={locale} label={t(locale, "maIhkIdent")} value={p?.ihk_ident ?? ""} />
            <Field id="bg_number" label={t(locale, "maBgNumber")} value={p?.bg_number ?? ""} />
            <Field id="pq_reg_nr" suggest={sug.pq_reg_nr} locale={locale} label={t(locale, "maPqRegNr")} value={p?.pq_reg_nr ?? ""} placeholder="KEP010.12345" />
            <Field id="pq_next_check_on" label={t(locale, "maPqNextCheck")} value={p?.pq_next_check_on ?? ""} type="date" />
          </div>

          <p className="pt-2 text-sm font-semibold">{t(locale, "maStaffAndClients")}</p>
          <div>
            <Label htmlFor="has_employees">{t(locale, "maHasEmployees")}</Label>
            <Select id="has_employees" name="has_employees" defaultValue={p?.has_employees ?? ""}>
              <option value="">{t(locale, "maNotSpecified")}</option>
              <option value="yes">{t(locale, "maHasEmployeesYes")}</option>
              <option value="no">{t(locale, "maHasEmployeesNo")}</option>
            </Select>
            <p className="mt-1 text-[11px] text-muted-foreground">{t(locale, "maHasEmployeesHint")}</p>
          </div>
          <div id="ma-clients" className="scroll-mt-24">
            <p className="mb-1 text-sm font-medium">{t(locale, "maClients")}</p>
            <div className="grid grid-cols-2 gap-x-3 sm:grid-cols-4">
              {clientCodes.map((code) => (
                <Checkbox
                  key={code}
                  name="client_known"
                  value={code}
                  label={CARRIER_PRESETS.find((c) => c.toUpperCase() === code) ?? code}
                  defaultChecked={hasClient(clients, code)}
                />
              ))}
            </div>
            <Input
              name="clients_other"
              defaultValue={otherClients.join(", ")}
              placeholder={t(locale, "maClientsOtherPlaceholder")}
              aria-label={t(locale, "maClientsOtherPlaceholder")}
            />
            <p className="mt-1 text-[11px] text-muted-foreground">{t(locale, "maClientsListsHint")}</p>
          </div>

          <p className="pt-2 text-sm font-semibold">{t(locale, "maContactTitle")}</p>
          <div className="grid grid-cols-2 gap-2">
            <Field id="contact_name" label={t(locale, "maContactName")} value={p?.contact_name ?? ""} />
            <Field id="contact_function" label={t(locale, "maContactFunction")} value={p?.contact_function ?? ""} />
            <Field id="contact_phone" label={t(locale, "phone")} value={p?.contact_phone ?? ""} type="tel" inputMode="tel" />
            <Field id="contact_email" label={t(locale, "email")} value={p?.contact_email ?? ""} type="email" />
          </div>
          <Field id="homepage" label={t(locale, "maHomepage")} value={p?.homepage ?? ""} />
          {canEdit && (
            <SubmitButton variant="secondary" className="w-full">
              {t(locale, "save")}
            </SubmitButton>
          )}
        </fieldset>
      </LeaveForm>

      <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-sm font-semibold">{t(locale, "maDirectorsTitle")}</p>
        <p className="text-xs text-muted-foreground">{t(locale, "maDirectorsHint")}</p>
        <MaDirectorsEditor
          canEdit={canEdit}
          directors={state.directors.map((d) => ({
            id: d.id,
            full_name: d.full_name,
            since: d.since,
            until: d.until,
            fz_ordered_on: d.fz_ordered_on,
          }))}
        />
      </section>

      <p className="px-1 text-xs text-muted-foreground">
        {t(locale, "maSitesHint")}{" "}
        <Link href="/settings/depots" className="font-medium text-accent hover:underline">
          {t(locale, "depots")}
        </Link>
      </p>
    </FocusScreen>
  );
}
