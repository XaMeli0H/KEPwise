// src/components/personnel/add-employee-form.tsx
"use client";

import { useActionState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { localToday } from "@/lib/i18n/local-date";
import { addEmployeeFormAction, type AddEmployeeState } from "@/lib/actions/employees";
import { SubmitButton } from "@/components/ui/submit-button";
import { Checkbox, Input, Label, Select } from "@/components/ui/input";
import { JOB_ROLE_KEY, JOB_ROLE_ORDER } from "@/lib/personnel/job-roles";
import { PersonalIdsFields } from "./personal-ids-fields";

export function AddEmployeeForm({ redirectOnSuccess = false }: { redirectOnSuccess?: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [state, action] = useActionState<AddEmployeeState, FormData>(
    addEmployeeFormAction,
    {},
  );
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (!state.ok) return;
    if (redirectOnSuccess) router.push("/employees");
    else formRef.current?.reset();
  }, [state, redirectOnSuccess, router]);

  return (
    <form ref={formRef} action={action} className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
      <p className="text-sm font-semibold">{t("addEmployee")}</p>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label htmlFor="first_name">{t("firstName")}</Label>
          <Input id="first_name" name="first_name" required />
        </div>
        <div>
          <Label htmlFor="last_name">{t("lastName")}</Label>
          <Input id="last_name" name="last_name" />
        </div>
      </div>
      <div>
        <Label htmlFor="phone">{t("phone")}</Label>
        <Input id="phone" name="phone" type="tel" inputMode="tel" />
      </div>
      <div>
        <Label htmlFor="address">{t("address")}</Label>
        <Input id="address" name="address" />
      </div>
      <div>
        <Label htmlFor="employee_code">{t("employeeCode")}</Label>
        <Input id="employee_code" name="employee_code" />
      </div>
      <div>
        <Label htmlFor="job_role">{t("jobRole")}</Label>
        <Select id="job_role" name="job_role" defaultValue="driver">
          {JOB_ROLE_ORDER.map((role) => (
            <option key={role} value={role}>
              {t(JOB_ROLE_KEY[role])}
            </option>
          ))}
        </Select>
      </div>
      {/* Маршрут (159): у нового водителя его обычно знают сразу. Оба поля
          необязательные, а ноль километров — осмысленный ответ, поэтому поле
          пустое, а не предзаполненное нулём. */}
      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label htmlFor="route_type">{t("empRouteType")}</Label>
          <Select id="route_type" name="route_type" defaultValue="">
            <option value="">{t("empRouteNotSet")}</option>
            <option value="via_depot">{t("empRouteViaDepot")}</option>
            <option value="direct_home">{t("empRouteDirectHome")}</option>
          </Select>
        </div>
        <div>
          <Label htmlFor="extra_km">{t("empExtraKm")}</Label>
          <Input id="extra_km" name="extra_km" type="number" min={0} max={500} inputMode="numeric" />
          <p className="mt-1 text-[11px] text-muted-foreground">{t("empExtraKmHint")}</p>
        </div>
      </div>
      <PersonalIdsFields />
      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label htmlFor="birth_date">{t("birthDate")}</Label>
          <Input id="birth_date" name="birth_date" type="date" />
        </div>
        {/* Практика по умолчанию с сегодняшнего дня: так берут почти всех, и
            пустое поле дороже лишнего — без него отпуск начнёт считаться с
            первого дня, то есть щедрее положенного. Очистить можно всегда. */}
        <div>
          <Label htmlFor="internship_started_on">{t("internshipStartedOn")}</Label>
          <Input id="internship_started_on" name="internship_started_on" type="date" defaultValue={localToday()} />
        </div>
      </div>
      <div>
        <Label htmlFor="employed_since">{t("employedSince")}</Label>
        <Input id="employed_since" name="employed_since" type="date" />
        <p className="mt-1 text-[11px] text-muted-foreground">{t("employedSinceHint")}</p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label htmlFor="vacation_days_per_year">{t("vacationEntitlement")}</Label>
          <Input
            id="vacation_days_per_year"
            name="vacation_days_per_year"
            type="number"
            min={0}
            inputMode="numeric"
          />
        </div>
        <div>
          <Label htmlFor="vacation_balance">{t("vacationBalance")}</Label>
          <Input
            id="vacation_balance"
            name="vacation_balance"
            type="number"
            inputMode="numeric"
          />
          <p className="mt-1 text-[11px] text-muted-foreground">{t("vacationBalanceHint")}</p>
        </div>
      </div>
      <div>
        <Checkbox
          id="vacation_prorated"
          name="vacation_prorated"
          defaultChecked
          label={t("vacationProrated")}
        />
        <p className="mt-1 text-[11px] text-muted-foreground">{t("vacationProratedHint")}</p>
      </div>
      <div>
        <Label htmlFor="notes">{t("notes")}</Label>
        <textarea
          id="notes"
          name="notes"
          rows={3}
          className="min-h-11 w-full rounded-full border border-border bg-card px-3 py-2 text-sm outline-none ring-blue-500 focus:ring-2"
        />
      </div>
      {state.error && <p className="text-sm text-danger">{t(state.error)}</p>}
      <SubmitButton className="w-full">
        {t("save")}
      </SubmitButton>
    </form>
  );
}
