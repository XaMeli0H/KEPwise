// Фильтр склада по модели парка. Именно по модели, а не по борту:
// совместимость запчасти задана моделью, поэтому 30 одинаковых машин дали бы
// 30 одинаковых строк. Список моделей — из самих позиций склада.
"use client";

import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { modelKey } from "@/lib/workshop/logic";
import type { CompatibleModel } from "@/types/database";

export function ModelFilter({
  models,
  value,
  archived = false,
}: {
  models: CompatibleModel[];
  value: string;
  /** Открыт архив — параметр сохраняется при смене модели. */
  archived?: boolean;
}) {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <select
      value={value}
      onChange={(e) => {
        const v = e.target.value;
        const qs = new URLSearchParams();
        if (v) qs.set("model", v);
        if (archived) qs.set("archived", "1");
        const q = qs.toString();
        // push (владелец 16.10): «Назад» возвращает прежний фильтр, а не уводит из склада.
        router.push(q ? `/workshop/stock?${q}` : "/workshop/stock", { scroll: false });
      }}
      aria-label={t("wsCompatibleModels")}
      className="min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm"
    >
      <option value="">{t("wsAllModels")}</option>
      {models.map((m) => (
        <option key={modelKey(m)} value={modelKey(m)}>
          {m.make} {m.model}
        </option>
      ))}
    </select>
  );
}
