"use client";

// Выбор должностей для ведомости инструктажа — галочками, с ЖИВЫМ составом.
//
// Почему не просто счётчик: при 60 сотрудниках в базе строка «попадёт 47» не
// отличима от тихой потери тринадцати, у которых пуста дата приёма. Поэтому
// рядом всегда стоит вторая строка — «не попадут M» — с раскрытием по именам и
// причиной у каждого. Прогулка по замыслу (16.09) отвергла вариант с одним
// числом именно на этом.
//
// Пересчёт идёт в браузере, потому что состав зависит от ДАТЫ инструктажа,
// которую человек меняет в этой же форме. В полезную нагрузку страницы уходят
// только имя, должность и даты работы — ни дат рождения, ни кадровых номеров:
// цикл 6/12 месяцев считается на сервере при создании, интерфейсу он не нужен.
import { useMemo, useState } from "react";
import { participantsFor, type BriefingEmployee } from "@/lib/briefings/rules";
import type { JobRole } from "@/types/database";

/** Сотрудник для пересчёта: `BriefingEmployee` + имя для списка исключённых. */
export type RosterPerson = BriefingEmployee & { full_name: string };

/**
 * Подписи приходят пропсами из серверного компонента, поэтому это СТРОКИ с
 * «{n}», а не функции: в браузер из RSC уезжает только сериализуемое, функция
 * по пути молча теряется.
 */
export interface RolePickerLabels {
  rolesTitle: string;
  /** «{n} человек попадёт в ведомость» */
  includedTemplate: string;
  /** «{n} не попадут — показать» */
  excludedTemplate: string;
  reasonNotWorking: string;
  reasonOtherRole: string;
  hide: string;
}

function withCount(template: string, n: number): string {
  return template.replace("{n}", String(n));
}

export function RolePicker({
  roster,
  roleOptions,
  selected,
  onChange,
  briefingDate,
  labels,
}: {
  roster: RosterPerson[];
  roleOptions: { value: JobRole; label: string }[];
  selected: JobRole[];
  onChange: (next: JobRole[]) => void;
  briefingDate: string;
  labels: RolePickerLabels;
}) {
  const [open, setOpen] = useState(false);

  const { included, excluded } = useMemo(
    () => participantsFor(roster, selected, briefingDate),
    [roster, selected, briefingDate],
  );

  const nameById = useMemo(
    () => new Map(roster.map((p) => [p.id, p.full_name])),
    [roster],
  );

  function toggle(role: JobRole) {
    onChange(selected.includes(role) ? selected.filter((r) => r !== role) : [...selected, role]);
  }

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">{labels.rolesTitle}</p>

      <div className="flex flex-wrap gap-2">
        {roleOptions.map((opt) => {
          const on = selected.includes(opt.value);
          return (
            <button
              key={opt.value}
              type="button"
              aria-pressed={on}
              onClick={() => toggle(opt.value)}
              className={`min-h-9 rounded-full border px-3 text-sm ${
                on
                  ? "border-transparent bg-accent text-accent-foreground font-medium"
                  : "border-border text-muted-foreground hover:bg-muted"
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      <p className="text-sm tabular-nums">{withCount(labels.includedTemplate, included.length)}</p>

      {excluded.length > 0 && (
        <div className="rounded-xl border border-dashed border-border p-3">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="text-xs tabular-nums text-muted-foreground underline"
          >
            {open ? labels.hide : withCount(labels.excludedTemplate, excluded.length)}
          </button>
          {open && (
            <ul className="mt-2 space-y-1">
              {excluded.map((e) => (
                <li key={e.employee_id} className="text-xs text-muted-foreground">
                  {nameById.get(e.employee_id) ?? e.employee_id}
                  {" · "}
                  {e.reason === "not_working" ? labels.reasonNotWorking : labels.reasonOtherRole}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

    </div>
  );
}
