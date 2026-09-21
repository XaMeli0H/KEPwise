"use client";

import { useRouter } from "next/navigation";
import { Select } from "@/components/ui/input";
import { useI18n } from "@/lib/i18n/context";

/** Выбор сотрудника для просмотра его отпусков (упрощает навигацию при 35+ людях). */
export function LeaveEmployeeFilter({
  employees,
  current,
}: {
  employees: { id: string; full_name: string }[];
  current: string;
}) {
  const router = useRouter();
  const { t } = useI18n();

  return (
    <Select
      aria-label={t("name")}
      defaultValue={current}
      onChange={(e) => {
        const id = e.target.value;
        router.replace(id ? `/scheduling?emp=${id}` : "/scheduling", { scroll: false });
      }}
    >
      <option value="">{t("allEmployees")}</option>
      {employees.map((e) => (
        <option key={e.id} value={e.id}>
          {e.full_name}
        </option>
      ))}
    </Select>
  );
}
