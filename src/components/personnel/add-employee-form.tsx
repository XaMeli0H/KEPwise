// src/components/personnel/add-employee-form.tsx
"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { localToday } from "@/lib/i18n/local-date";
import { addEmployeeFormAction, type AddEmployeeState } from "@/lib/actions/employees";
import { SubmitButton } from "@/components/ui/submit-button";
import { Checkbox, Input, Label, Select } from "@/components/ui/input";
import { JOB_ROLE_KEY, JOB_ROLE_ORDER } from "@/lib/personnel/job-roles";
import { PersonalIdsFields } from "./personal-ids-fields";
import { balanceEditable, baseYearOf } from "@/lib/scheduling/vacation-ledger";

export function AddEmployeeForm({ redirectOnSuccess = false }: { redirectOnSuccess?: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [state, action] = useActionState<AddEmployeeState, FormData>(
    addEmployeeFormAction,
    {},
  );
  const formRef = useRef<HTMLFormElement>(null);
  // Стажировка — не общий случай, а вариант: человека берут и сразу по рабочему
  // контракту. Пока галочка выключена, поля практики в форме нет вовсе, и в
  // отправку оно не попадает — иначе в карточке появлялась бы дата стажировки у
  // того, кто никогда не стажировался.
  const [withInternship, setWithInternship] = useState(false);
  // Даты из самой формы — чтобы спрятать «Urlaub übrig heute», когда вписывать
  // нечего: практика без договора или договор с будущего года. Сервер такое
  // значение молча отбросил бы (то же правило balanceEditable).
  const [internshipDate, setInternshipDate] = useState(() => localToday());
  const [employedSince, setEmployedSince] = useState("");
  const canEnterBalance = balanceEditable(
    baseYearOf({
      employed_since: employedSince || null,
      internship_started_on: withInternship ? internshipDate || null : null,
    }),
    Number(localToday().slice(0, 4)),
  );

  useEffect(() => {
    if (!state.ok) return;
    // Сотрудник заведён, а остаток не записался: уводить со страницы нельзя —
    // предупреждение пропало бы. Форму очищаем, чтобы не завести его дважды.
    if (redirectOnSuccess && !state.warning) router.push("/employees");
    else formRef.current?.reset();
  }, [state, redirectOnSuccess, router]);

  return (
    <form
      ref={formRef}
      action={action}
      // reset() после сохранения чистит поля, но не их зеркала в состоянии.
      onReset={() => {
        setEmployedSince("");
        setInternshipDate(localToday());
      }}
      className="space-y-3 rounded-2xl bg-card p-4 shadow-sm"
    >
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
      <div>
        <Label htmlFor="birth_date">{t("birthDate")}</Label>
        <Input id="birth_date" name="birth_date" type="date" />
      </div>

      <div>
        <Checkbox
          id="has_internship"
          checked={withInternship}
          onChange={(e) => {
            setWithInternship(e.target.checked);
            // Поле практики появляется заново со «сегодня» — зеркало тоже.
            setInternshipDate(localToday());
          }}
          label={t("hasInternship")}
        />
        <p className="mt-1 text-[11px] text-muted-foreground">{t("hasInternshipHint")}</p>
      </div>

      {/* Дата практики — только при включённой галочке. Сегодняшний день как
          умолчание: если стажировку отметили, она почти всегда начинается
          сегодня, а пустое поле дороже лишнего — без него отпуск считался бы с
          первого дня, то есть щедрее положенного. */}
      {withInternship && (
        <div>
          <Label htmlFor="internship_started_on">{t("internshipStartedOn")}</Label>
          <Input
            id="internship_started_on"
            name="internship_started_on"
            type="date"
            defaultValue={localToday()}
            onChange={(e) => setInternshipDate(e.target.value)}
          />
        </div>
      )}
      <div>
        <Label htmlFor="employed_since">{t("employedSince")}</Label>
        <Input
          id="employed_since"
          name="employed_since"
          type="date"
          onChange={(e) => setEmployedSince(e.target.value)}
        />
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
        {canEnterBalance ? (
          <div>
            <Label htmlFor="vacation_balance">{t("vacationBalance")}</Label>
            <Input
              id="vacation_balance"
              name="vacation_balance"
              type="number"
              step="any"
              inputMode="decimal"
            />
            <p className="mt-1 text-[11px] text-muted-foreground">{t("vacationBalanceHint")}</p>
          </div>
        ) : (
          <p className="self-end text-[11px] text-muted-foreground">{t("vacationBalanceNotNow")}</p>
        )}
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
      {state.ok && state.warning && <p className="text-sm text-warning">{t(state.warning)}</p>}
      <SubmitButton className="w-full">
        {t("save")}
      </SubmitButton>
    </form>
  );
}
