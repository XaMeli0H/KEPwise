"use client";

// Инструктаж при приёме: один экран на все недостающие темы.
//
// Почему одним экраном, а не мастером с шагами: в проекте уже решено, что
// «мастер» — это одна прокручиваемая страница без кнопок «дальше» (образец —
// замена автомобиля). Кадровик заполняет дату, продолжительность и кто
// проводит один раз на все четыре темы: спрашивать это четырежды значило бы
// заставить его вводить одно и то же.
//
// Продолжительность — ВИДИМОЕ поле, а не подставленное молча. Она печатается в
// Nachweis, который читает инспектор, и число, которого никто не вводил, в
// доказательном документе — выдуманное доказательство.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createHiringBriefings, type HiringTopicInput } from "@/lib/actions/briefings";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import type { BriefingCategory } from "@/types/database";

/** Тема, которой у человека ещё нет — с готовым текстом от сервера. */
export interface HiringTopicOption {
  category: BriefingCategory;
  no: number;
  title: string;
  /** Содержание: текст последней закрытой ведомости фирмы, иначе черновик по нормам. */
  content: string;
  law: string;
  recurrence: string;
}

export interface HiringFormLabels {
  topics: string;
  date: string;
  duration: string;
  instructor: string;
  instructorRole: string;
  submit: string;
  topicsRequired: string;
  /** Все четыре уже подписаны — заводить нечего. */
  allDone: string;
}

export function HiringBriefingForm({
  employeeId,
  options,
  today,
  defaultInstructor,
  defaultInstructorRole,
  labels,
}: {
  employeeId: string;
  options: HiringTopicOption[];
  today: string;
  defaultInstructor: string;
  defaultInstructorRole: string;
  labels: HiringFormLabels;
}) {
  const { tError } = useI18n();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // По умолчанию отмечены все недостающие темы: приём закрывают целиком, а
  // снять лишнюю дешевле, чем вспомнить про забытую.
  const [picked, setPicked] = useState<BriefingCategory[]>(options.map((o) => o.category));
  const [date, setDate] = useState(today);
  const [duration, setDuration] = useState("45");
  const [instructor, setInstructor] = useState(defaultInstructor);
  const [instructorRole, setInstructorRole] = useState(defaultInstructorRole);

  const field = "w-full rounded-xl border border-border bg-background px-3 py-2 text-sm";

  function toggle(category: BriefingCategory) {
    setPicked((prev) =>
      prev.includes(category) ? prev.filter((c) => c !== category) : [...prev, category],
    );
  }

  function submit() {
    setError(null);
    if (picked.length === 0) {
      setError(labels.topicsRequired);
      return;
    }
    const topics: HiringTopicInput[] = options
      .filter((o) => picked.includes(o.category))
      .map((o) => ({ category: o.category, title: o.title, content_summary: o.content }));

    startTransition(async () => {
      try {
        const result = await createHiringBriefings({
          employeeId,
          topics,
          briefing_date: date,
          duration_minutes: Number(duration),
          instructor_name: instructor.trim(),
          instructor_role: instructorRole.trim(),
        });
        // Ведём к первой ведомости, которую предстоит подписать: созданной или
        // уже начатой. Если подписывать нечего (всё подписано другим человеком
        // параллельно) — возвращаем в карточку, а не в пустой обход.
        const first = result.created[0] ?? result.resumed[0] ?? null;
        router.push(
          first
            ? `/compliance-management/briefings/${first.briefingId}/round`
            : `/employees/${employeeId}`,
        );
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  }

  if (options.length === 0) {
    return <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">{labels.allDone}</p>;
  }

  return (
    <div className="space-y-4">
      <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-sm font-medium">{labels.topics}</p>
        <ul className="space-y-1">
          {options.map((o) => {
            const on = picked.includes(o.category);
            return (
              <li key={o.category}>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggle(o.category)}
                  className="flex w-full items-start gap-2 rounded-xl px-2 py-2 text-left hover:bg-background"
                >
                  <span
                    className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border text-xs ${
                      on ? "border-accent bg-accent text-accent-foreground" : "border-border text-transparent"
                    }`}
                  >
                    ✓
                  </span>
                  <span className="min-w-0">
                    <span className="text-sm">
                      <span className="tabular-nums text-muted-foreground">{o.no} </span>
                      {o.title}
                    </span>
                    <span className="block text-[11px] text-muted-foreground">
                      {o.law} · {o.recurrence}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <div className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
        <div className="flex gap-3">
          <label className="block flex-1 space-y-1">
            <span className="text-sm font-medium">{labels.date}</span>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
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
