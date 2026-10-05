// Строка «Ответственный: Имя · дата» (05.10, владелец: «ответственный — тот, кто создал»).
// Отдельного поля «ответственный» нет и не будет: им считается автор записи, его база
// хранит сама (`created_by` / `recorded_by`), и забыть заполнить его нельзя. Тем же видом —
// «Отменено: Имя · дата» у отменённых. Серверный компонент: имя и дата приходят готовыми.
import { AppIcon } from "@/components/ui/app-icon";

export function AuthorLine({
  label,
  name,
  date,
  className = "",
}: {
  /** «Ответственный», «Отменено» — уже переведено. */
  label: string;
  /** Имя автора; пусто — учётную запись удалили, пишем «—». */
  name: string | null | undefined;
  /** Дата уже в формате языка; пусто — без даты. */
  date?: string | null;
  className?: string;
}) {
  return (
    <p className={`text-xs text-muted-foreground ${className}`}>
      <AppIcon name="user" className="inline size-3 -translate-y-px" /> {label}: {name || "—"}
      {date ? ` · ${date}` : ""}
    </p>
  );
}
