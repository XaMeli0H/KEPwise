// src/components/personnel/add-employee-form.tsx
"use client";

import { useActionState, useEffect, useRef } from "react";
import { useI18n } from "@/lib/i18n/context";
import { addEmployeeFormAction, type AddEmployeeState } from "@/lib/actions/employees";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

export function AddEmployeeForm() {
  const { t } = useI18n();
  const [state, action, pending] = useActionState<AddEmployeeState, FormData>(
    addEmployeeFormAction,
    {},
  );
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.ok) formRef.current?.reset();
  }, [state]);

  return (
    <form ref={formRef} action={action} className="mb-6 space-y-3 rounded-2xl bg-card p-4 shadow-sm">
      <p className="text-sm font-semibold">{t("addEmployee")}</p>
      <div>
        <Label htmlFor="full_name">{t("name")}</Label>
        <Input id="full_name" name="full_name" required />
      </div>
      <div>
        <Label htmlFor="employee_code">{t("employeeCode")}</Label>
        <Input id="employee_code" name="employee_code" />
      </div>
      {state.error && <p className="text-sm text-danger">{t(state.error)}</p>}
      <Button type="submit" disabled={pending} className="w-full">
        {t("save")}
      </Button>
    </form>
  );
}
