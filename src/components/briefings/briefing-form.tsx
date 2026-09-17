"use client";

// Создание инструктажа (§ 7.2 спека). Состав ведомости решает не эта форма, а
// `participantsFor` внутри `RolePicker` — здесь только поля записи и отправка.
//
// Все подписи приходят пропсами: компонент клиентский, а словарь разбирает
// серверная страница, поэтому ключи i18n сюда не тянем.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createBriefing } from "@/lib/actions/briefings";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { RolePicker, type RolePickerLabels, type RosterPerson } from "./role-picker";
import type { BriefingCategory, JobRole } from "@/types/database";

export interface BriefingFormLabels extends RolePickerLabels {
  category: string;
  title: string;
  date: string;
  duration: string;
  instructor: string;
  instructorRole: string;
  topics: string;
  submit: string;
  rolesRequired: string;
}

export function BriefingForm({
  roster,
  roleOptions,
  categoryOptions,
  today,
  labels,
}: {
  roster: RosterPerson[];
  roleOptions: { value: JobRole; label: string }[];
  categoryOptions: { value: BriefingCategory; label: string }[];
  today: string;
  labels: BriefingFormLabels;
}) {
  const { tError } = useI18n();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const [category, setCategory] = useState<BriefingCategory>(categoryOptions[0]?.value ?? "arbeitsschutz");
  const [title, setTitle] = useState("");
  const [briefingDate, setBriefingDate] = useState(today);
  const [duration, setDuration] = useState("45");
  const [instructor, setInstructor] = useState("");
  const [instructorRole, setInstructorRole] = useState("");
  const [topics, setTopics] = useState("");
  const [roles, setRoles] = useState<JobRole[]>([]);

  const field = "w-full rounded-xl border border-border bg-background px-3 py-2 text-sm";

  function submit() {
    setError(null);
    if (roles.length === 0) {
      setError(labels.rolesRequired);
      return;
    }
    startTransition(async () => {
      try {
        const created = await createBriefing({
          category,
          title: title.trim(),
          content_summary: topics.trim(),
          briefing_date: briefingDate,
          duration_minutes: Number(duration),
          instructor_name: instructor.trim(),
          instructor_role: instructorRole.trim(),
          job_roles: roles,
        });
        // createBriefing возвращает { id, participants } — уводим сразу в карточку.
        router.push(`/compliance-management/briefings/${created.id}`);
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  }

  return (
    <div className="space-y-4">
      <div className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
        <label className="block space-y-1">
          <span className="text-sm font-medium">{labels.category}</span>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as BriefingCategory)}
            className={field}
          >
            {categoryOptions.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>

        <label className="block space-y-1">
          <span className="text-sm font-medium">{labels.title}</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} className={field} />
        </label>

        <div className="flex gap-3">
          <label className="block flex-1 space-y-1">
            <span className="text-sm font-medium">{labels.date}</span>
            <input
              type="date"
              value={briefingDate}
              onChange={(e) => setBriefingDate(e.target.value)}
              className={`${field} tabular-nums`}
            />
          </label>
          <label className="block w-32 space-y-1">
            <span className="text-sm font-medium">{labels.duration}</span>
            <input
              type="number"
              min={1}
              max={600}
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
              className={`${field} tabular-nums`}
            />
          </label>
        </div>

        <div className="flex gap-3">
          <label className="block flex-1 space-y-1">
            <span className="text-sm font-medium">{labels.instructor}</span>
            <input value={instructor} onChange={(e) => setInstructor(e.target.value)} className={field} />
          </label>
          <label className="block flex-1 space-y-1">
            <span className="text-sm font-medium">{labels.instructorRole}</span>
            <input
              value={instructorRole}
              onChange={(e) => setInstructorRole(e.target.value)}
              className={field}
            />
          </label>
        </div>

        <label className="block space-y-1">
          <span className="text-sm font-medium">{labels.topics}</span>
          <textarea
            value={topics}
            onChange={(e) => setTopics(e.target.value)}
            rows={3}
            className={field}
          />
        </label>
      </div>

      <div className="rounded-2xl bg-card p-4 shadow-sm">
        <RolePicker
          roster={roster}
          roleOptions={roleOptions}
          selected={roles}
          onChange={setRoles}
          briefingDate={briefingDate}
          labels={labels}
        />
      </div>

      {error && <p className="text-sm text-danger">{error}</p>}

      <button
        type="button"
        onClick={submit}
        disabled={pending}
        className="min-h-11 w-full rounded-xl bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50"
      >
        {labels.submit}
      </button>
    </div>
  );
}
