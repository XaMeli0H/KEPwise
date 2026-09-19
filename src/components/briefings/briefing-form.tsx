"use client";

// Создание инструктажа (§ 7.2 спека). Состав ведомости решает не эта форма, а
// `participantsFor` внутри `RolePicker` — здесь только поля записи и отправка.
//
// Главный путь — четыре обязательные темы годового цикла: их выбирают
// карточкой, и название с содержанием подставляются сами. Свой инструктаж
// остался отдельной карточкой рядом: он редкий, но без него фирма не проведёт
// тему, которой нет в справочнике.
//
// Все подписи приходят пропсами: компонент клиентский, а словарь разбирает
// серверная страница, поэтому ключи i18n сюда не тянем.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createBriefing } from "@/lib/actions/briefings";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { uploadBriefingMaterial, type UploadedMaterial } from "@/lib/briefings/material-upload";
import { RolePicker, type RolePickerLabels, type RosterPerson } from "./role-picker";
import type { BriefingCategory, JobRole } from "@/types/database";

/** Готовая тема из справочника — уже переведённая страницей. */
export interface PresetOption {
  no: number;
  category: BriefingCategory;
  title: string;
  /** Черновик содержания: перечень того, что входит в тему. */
  content: string;
  /** Нормы — подсказкой на карточке. */
  law: string;
  /** «Каждый год» или «при приёме на работу». */
  recurrence: string;
}

export interface BriefingFormLabels extends RolePickerLabels {
  presetsTitle: string;
  presetsHint: string;
  customTitle: string;
  category: string;
  title: string;
  date: string;
  duration: string;
  instructor: string;
  instructorRole: string;
  topics: string;
  material: string;
  materialFailed: string;
  /** Файл тяжелее потолка хранилища. */
  materialTooLarge: string;
  /** Формат не из списка (не PDF, не презентация, не документ). */
  materialWrongType: string;
  submit: string;
  rolesRequired: string;
}

export function BriefingForm({
  roster,
  roleOptions,
  categoryOptions,
  presetOptions,
  today,
  orgId,
  labels,
}: {
  roster: RosterPerson[];
  roleOptions: { value: JobRole; label: string }[];
  categoryOptions: { value: BriefingCategory; label: string }[];
  presetOptions: PresetOption[];
  today: string;
  /** Нужен для пути в бакете: файл грузится из браузера, мимо лимита server action. */
  orgId: string;
  labels: BriefingFormLabels;
}) {
  const { tError } = useI18n();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // Форма открывается на первой обязательной теме: так выглядит обычный день —
  // фирма проводит годовой инструктаж, а не выдумывает свой.
  const first = presetOptions[0] ?? null;
  const [presetNo, setPresetNo] = useState<number | null>(first?.no ?? null);
  const [category, setCategory] = useState<BriefingCategory>(
    first?.category ?? categoryOptions[0]?.value ?? "arbeitsschutz",
  );
  const [title, setTitle] = useState(first?.title ?? "");
  const [topics, setTopics] = useState(first?.content ?? "");
  const [briefingDate, setBriefingDate] = useState(today);
  const [duration, setDuration] = useState("45");
  const [instructor, setInstructor] = useState("");
  const [instructorRole, setInstructorRole] = useState("");
  const [roles, setRoles] = useState<JobRole[]>([]);
  const [material, setMaterial] = useState<UploadedMaterial | null>(null);
  const [uploading, setUploading] = useState(false);

  const field = "w-full rounded-xl border border-border bg-background px-3 py-2 text-sm";
  const card = (active: boolean) =>
    `min-h-11 rounded-xl border p-3 text-left ${
      active ? "border-accent bg-accent/10" : "border-border bg-background"
    }`;

  function choosePreset(p: PresetOption) {
    setPresetNo(p.no);
    setCategory(p.category);
    setTitle(p.title);
    setTopics(p.content);
  }

  function chooseCustom() {
    setPresetNo(null);
    // Поля черновика очищаем: чужой текст, оставшийся в своей ведомости, попал
    // бы в Nachweis как содержание проведённого инструктажа.
    const own = categoryOptions.find((o) => !presetOptions.some((p) => p.category === o.value));
    setCategory(own?.value ?? categoryOptions[0]?.value ?? "arbeitsschutz");
    setTitle("");
    setTopics("");
  }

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
          material_path: material?.path ?? null,
          material_name: material?.name ?? null,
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
      <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
        <div className="space-y-1">
          <h2 className="text-sm font-semibold">{labels.presetsTitle}</h2>
          <p className="text-xs text-muted-foreground">{labels.presetsHint}</p>
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          {presetOptions.map((p) => (
            <button
              key={p.no}
              type="button"
              aria-pressed={presetNo === p.no}
              onClick={() => choosePreset(p)}
              className={card(presetNo === p.no)}
            >
              <span className="flex items-baseline gap-2">
                <span className="text-xs tabular-nums text-muted-foreground">{p.no}</span>
                <span className="text-sm font-medium">{p.title}</span>
              </span>
              <span className="mt-1 block text-xs text-muted-foreground">{p.law}</span>
              {/* Периодичность решает, вернётся ли тема через год: годовой цикл
                  только у общего инструктажа, остальные три — при приёме. */}
              <span className="mt-1 block text-xs text-muted-foreground">{p.recurrence}</span>
            </button>
          ))}

          <button
            type="button"
            aria-pressed={presetNo === null}
            onClick={chooseCustom}
            className={card(presetNo === null)}
          >
            <span className="text-sm font-medium">{labels.customTitle}</span>
          </button>
        </div>

        {/* Список тем нужен только своему инструктажу: у готовой темы категория
            уже выбрана карточкой, и второй выбор рядом только путал бы. */}
        {presetNo === null && (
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
        )}
      </section>

      <div className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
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

        {/* Материал грузится СРАЗУ, до создания записи: файл идёт напрямую в
            Storage (за лимитом тела server action), а в запись уезжают только
            путь и имя. Имя печатается в Nachweis, поэтому храним как есть. */}
        <label className="block space-y-1">
          <span className="text-sm font-medium">{labels.material}</span>
          <input
            type="file"
            accept=".pdf,.ppt,.pptx,.doc,.docx"
            disabled={uploading || pending}
            className={field}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              setError(null);
              setUploading(true);
              try {
                setMaterial(await uploadBriefingMaterial(orgId, file));
              } catch (err) {
                setMaterial(null);
                // Причина отказа должна быть названа: «не получилось» на файле в
                // 28 МБ оставляет человека гадать, что он сделал не так.
                const code = err instanceof Error ? err.message : "";
                setError(
                  code === "file_too_large"
                    ? labels.materialTooLarge
                    : code === "file_type_unsupported"
                      ? labels.materialWrongType
                      : labels.materialFailed,
                );
              } finally {
                setUploading(false);
              }
            }}
          />
          {material && <span className="text-xs text-muted-foreground">{material.name}</span>}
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
