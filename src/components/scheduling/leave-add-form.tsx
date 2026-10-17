"use client";

// Форма «Добавить отсутствие». До 27.09 была серверной формой: отказ действия
// (конец раньше начала, отпуск поверх отпуска) уводил на экран ошибки, и
// введённое пропадало (ночной аудит 27.09, S1-M4). Теперь отказ — строкой под
// кнопкой, поля остаются как были, а «по» не даёт выбрать день раньше «с».
//
// Отправка — через onSubmit, а не `<form action>`: React 19 после действия
// формы сбрасывает её поля, то есть при отказе человек снова терял бы ввод.
//
// С 13.10 в списке «Вид» есть больничный (решение владельца): диспетчер заводит
// его там же, где отпуск, а не идёт за этим в карточку сотрудника. Сохраняет
// его то же действие, что и карточка (`addSickLeave`), — проверки одни: дубль на
// те же дни, один скан — одна запись, запрет провайдеру.
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { addSickLeave } from "@/lib/actions/personnel";
import { Button } from "@/components/ui/button";
import { useSettledRefresh } from "@/components/ui/use-settled-refresh";
import { SICK_KIND } from "./sick-kind";
import { SickLeaveExtraFields, type SickExtraHandle } from "./sick-leave-extra-fields";

/** `back` — форма отдельным экраном: закрыть её (шагом назад к `back`), а не сбросить. */
export type LeaveAddResult = { error?: string; back?: string } | void;

export type LeaveAddSick = {
  orgId: string;
  /** Сотрудник, выбранный в списке при открытии формы. */
  initialEmployeeId: string;
  /** Куда уйти после записи. */
  returnTo?: string;
  /** Открыта ли смотрящему карточка сотрудника — туда или под календарь ведёт «к больничному». */
  cardAccess: boolean;
  /** Недавние больничные без скана — по сотруднику. */
  withoutScan: Record<string, { id: string; label: string }[]>;
};

export function LeaveAddForm({
  action,
  submitLabel,
  className,
  sick,
  children,
}: {
  action: (formData: FormData) => Promise<LeaveAddResult>;
  submitLabel: string;
  className?: string;
  /** Больничный в списке «Вид»; нет — пункта нет (провайдер). */
  sick?: LeaveAddSick;
  children: ReactNode;
}) {
  const { t, tError } = useI18n();
  const { refresh } = useSettledRefresh();
  const form = useRef<HTMLFormElement>(null);
  const extra = useRef<SickExtraHandle>(null);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [isSick, setIsSick] = useState(false);
  const [employeeId, setEmployeeId] = useState(sick?.initialEmployeeId ?? "");

  // «По» не раньше «с»: браузер сам не даст выбрать и отправить такой день.
  useEffect(() => {
    const el = form.current;
    if (!el) return;
    const field = (name: string) => el.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | null;
    const sync = () => {
      const starts = field("starts_on") as HTMLInputElement | null;
      const ends = field("ends_on") as HTMLInputElement | null;
      const sickNow = field("leave_type")?.value === SICK_KIND;
      if (starts && ends) ends.min = starts.value;
      setIsSick(sickNow);
      setEmployeeId(field("employee_id")?.value ?? "");
    };
    el.addEventListener("change", sync);
    el.addEventListener("input", sync);
    return () => {
      el.removeEventListener("change", sync);
      el.removeEventListener("input", sync);
    };
  }, []);

  const saveSick = (data: FormData) => {
    const value = (name: string) => String(data.get(name) ?? "");
    const startsOn = value("starts_on");
    const endsOn = value("ends_on");
    if (!value("employee_id") || !startsOn) return setError(t("errFieldMissing"));
    if (endsOn && endsOn < startsOn) return setError(t("errDatesConflict"));
    if (extra.current?.uploading()) return setError(t("docFileUploadingBlock"));
    startTransition(async () => {
      try {
        await addSickLeave({
          employee_id: value("employee_id"),
          starts_on: startsOn,
          ends_on: endsOn || null,
          note: value("sick_note").trim(),
          certificate_path: extra.current?.path() ?? null,
        });
        extra.current?.commit();
        refresh(sick?.returnTo);
      } catch (err) {
        // Те же развилки, что у формы в карточке (`SickLeaveAddForm`).
        const code = errorCode(err);
        if (code === "sickCertAlreadyUsed") {
          // Повтор после потерянного ответа: запись уже есть и скан закреплён ею.
          extra.current?.commit();
          extra.current?.reset();
          refresh();
        } else if (code === "sickLeaveOverlap") {
          refresh();
        } else if (code === "sickCertGone") {
          // Скан снят ночной уборкой — поле пустеет, файл прикладывают заново.
          extra.current?.reset();
        }
        setError(tError(code));
      }
    });
  };

  return (
    <form
      ref={form}
      className={className}
      onSubmit={(e) => {
        e.preventDefault();
        if (pending) return;
        const data = new FormData(e.currentTarget);
        setError(null);
        if (sick && data.get("leave_type") === SICK_KIND) return saveSick(data);
        // С больничным в списке «по» не помечено обязательным (у него пусто —
        // «ещё болеет»), поэтому у отпуска пустое «по» отбиваем здесь.
        if (sick && !data.get("ends_on")) return setError(t("errFieldMissing"));
        startTransition(async () => {
          const res = await action(data);
          if (res && res.error) setError(tError(res.error));
          // Форма отдельным экраном — закрыть её шагом назад (не redirect из действия: в
          // server action он — push, и «Назад» с экрана под формой открывал её снова, 17.10).
          else if (res && res.back) refresh(res.back);
          // Успех без перехода (форма под списком): поля — к исходным, как было
          // у серверной формы.
          else form.current?.reset();
        });
      }}
    >
      {children}
      {sick && isSick && employeeId && (
        <SickLeaveExtraFields
          key={employeeId}
          orgId={sick.orgId}
          employeeId={employeeId}
          withoutScan={sick.withoutScan[employeeId] ?? []}
          cardAccess={sick.cardAccess}
          handle={extra}
        />
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <Button type="submit" className="w-full" loading={pending} disabled={pending}>
        {submitLabel}
      </Button>
    </form>
  );
}
