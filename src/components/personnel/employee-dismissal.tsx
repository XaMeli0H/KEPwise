"use client";

// Увольнение на карточке сотрудника — в два шага. Сначала одна кнопка
// «Уволить сотрудника»; по нажатию раскрывается компактная форма: основание
// (обязательно), дата, необязательный скан и подтверждение. Так низ карточки
// не занят крупной красной формой, которая нужна раз за всю работу человека.
//
// Скан грузится в Storage сразу при выборе (лимит тела server action — 2 МБ), в
// действие уходит только путь; строку документа создаёт archiveEmployee после
// архива.
import { useEffect, useId, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { archiveEmployee, discardUploadedEmployeeFile } from "@/lib/actions/personnel";
import { localToday } from "@/lib/i18n/local-date";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { TERMINATION_KEY } from "@/lib/personnel/termination";
import { TERMINATION_TYPES, type TerminationType } from "@/types/database";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import {
  DOCUMENT_FILE_ACCEPT,
  DOCUMENT_FILE_INPUT_CLASS,
  useDocumentUpload,
} from "@/components/personnel/use-document-upload";

/**
 * Что увольнение сделает со входом этого человека (R2/SEC1a, /qa 28.09) — карточка
 * узнаёт заранее: `owner` / `last_admin` — увольнение откажет, `held` — пройдёт,
 * но вход закроет только админ.
 */
export type DismissalAccessNotice = "owner" | "last_admin" | "held" | null;

export function EmployeeDismissal({
  orgId,
  employeeId,
  presetDate,
  accessNotice = null,
  callerIsAdmin = false,
  aside,
}: {
  orgId: string;
  employeeId: string;
  /** Уже заданная дата увольнения (конец срочного договора); нет — сегодня. */
  presetDate: string | null;
  accessNotice?: DismissalAccessNotice;
  /** Советы «отвяжи аккаунт», «дай права админа» — только тому, кто это может. */
  callerIsAdmin?: boolean;
  /**
   * Кнопка слева от «Уволить» в том же ряду (29.09: «Выгрузить данные»). Пока
   * открыта форма увольнения — прячется: форме нужна вся ширина карточки.
   */
  aside?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const { t } = useI18n();

  const close = () => {
    setOpen(false);
    // Фокус возвращаем на кнопку, иначе он пропадает вместе со свёрнутой формой.
    requestAnimationFrame(() => toggleRef.current?.focus());
  };

  return (
    <div className={aside && !open ? "grid grid-cols-2 gap-3" : undefined}>
      {aside && !open && <div className="min-w-0">{aside}</div>}
      <Button
        ref={toggleRef}
        type="button"
        variant="secondary"
        aria-expanded={open}
        aria-controls={open ? "employee-dismissal-step" : undefined}
        onClick={() => (open ? close() : setOpen(true))}
        className="min-h-12 w-full border border-danger/40 bg-transparent! text-danger!"
        hidden={open}
      >
        {t("dismissEmployee")}
      </Button>
      {open && (
        <DismissalStep
          orgId={orgId}
          employeeId={employeeId}
          presetDate={presetDate}
          accessNotice={accessNotice}
          callerIsAdmin={callerIsAdmin}
          onCancel={close}
        />
      )}
    </div>
  );
}

/** Текст заранее о входе; `blocks` — увольнение откажет, кнопку не даём. */
export function dismissalAccessText(
  notice: DismissalAccessNotice,
  callerIsAdmin: boolean,
): { key: string; blocks: boolean } | null {
  if (notice === "owner") return { key: callerIsAdmin ? "errDismissOwnerAccount" : "errDismissOwnerAccountAsk", blocks: true };
  if (notice === "last_admin") return { key: callerIsAdmin ? "errDismissLastAdmin" : "errDismissLastAdminAsk", blocks: true };
  if (notice === "held") return { key: "dismissalAccessWillStayOpen", blocks: false };
  return null;
}

function DismissalStep({
  orgId,
  employeeId,
  presetDate,
  accessNotice,
  callerIsAdmin,
  onCancel,
}: {
  orgId: string;
  employeeId: string;
  presetDate: string | null;
  accessNotice: DismissalAccessNotice;
  callerIsAdmin: boolean;
  onCancel: () => void;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const uid = useId();
  // «Сегодня» — с часов устройства в момент раскрытия шага (T5, /qa 28.09): день
  // сервера, пришедший с карточкой, устаревает, если её открыли до полуночи, и
  // увольнение «сегодня» уходило бы вчерашней датой.
  const [today] = useState(() => localToday());
  const [type, setType] = useState<TerminationType | null>(null);
  const [until, setUntil] = useState(presetDate ?? today);
  const access = dismissalAccessText(accessNotice, callerIsAdmin);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const upload = useDocumentUpload(orgId, employeeId);
  const firstRadio = useRef<HTMLInputElement>(null);

  useEffect(() => {
    firstRadio.current?.focus();
  }, []);

  const uploading = upload.state === "uploading";
  const canSubmit = !!type && !!until && !uploading && !pending && !access?.blocks;
  // Дата в будущем — в архив человек сегодня не уходит: он работает до
  // последнего дня, а убирает его ночной проход. Кнопка, обещающая архив,
  // обещала бы то, чего не произойдёт. Сравниваем с СЕГОДНЯ в поясе фирмы, а не
  // с датой по умолчанию: та бывает уже заполненной, и тогда сравнение врёт.
  const scheduled = until > today;

  const onSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit || !type) return;
    setError(null);
    startTransition(async () => {
      try {
        const result = await archiveEmployee({
          id: employeeId,
          termination_type: type,
          employed_until: until,
          document_path: upload.path ?? undefined,
        });
        // Архив состоялся — компонент сейчас исчезнет (карточка станет архивной),
        // поэтому недоделанное передаём карточке через адрес, как notReleased.
        const params = new URLSearchParams();
        if (result?.notReleased?.length) params.set("notReleased", "1");
        if (upload.path && result && !result.documentSaved) params.set("scanNotSaved", "1");
        if (result?.accessNotClosed) params.set("accessNotClosed", "1");
        if (params.size) router.push(`/employees/${employeeId}?${params}`);
        else router.refresh();
        // Дата в будущем — карточка НЕ станет архивной, и форма сама не исчезнет.
        // Не закрыть её значит оставить человека перед той же кнопкой: он нажмёт
        // второй раз и получит второй скан и второе событие в журнале.
        if (result?.scheduled) onCancel();
      } catch (e) {
        setError(tError(errorCode(e)));
        // Отказ пришёл до архива (владелец, последний админ, нет права): скан,
        // загруженный в этой форме, ни к чему не привязан — убираем, иначе он
        // лежал бы в бакете без строки (R2). Сервер сам сверит, что ссылок нет.
        if (upload.path) {
          void discardUploadedEmployeeFile(upload.path);
          upload.reset();
        }
      }
    });
  };

  return (
    <form
      id="employee-dismissal-step"
      onSubmit={onSubmit}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !pending) {
          event.preventDefault();
          onCancel();
        }
      }}
      className="space-y-3"
    >
      {/* Основание обязательно (146): без него отчёт по текучке и бухгалтерия
          не различат, кто ушёл сам. */}
      <fieldset>
        <legend className="text-sm font-semibold">{t("terminationType")}</legend>
        <div className="mt-1">
          {TERMINATION_TYPES.map((k, i) => (
            <label key={k} className="-mx-1 flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg px-1 text-[13px] leading-tight active:bg-muted">
              <input
                ref={i === 0 ? firstRadio : undefined}
                type="radio"
                name={`${uid}-termination`}
                value={k}
                checked={type === k}
                onChange={() => setType(k)}
                required
                className="size-4 shrink-0 accent-accent"
              />
              {t(TERMINATION_KEY[k])}
            </label>
          ))}
        </div>
      </fieldset>

      <div>
        <Label htmlFor={`${uid}-until`}>{t("employedUntil")}</Label>
        <Input id={`${uid}-until`} type="date" value={until} onChange={(e) => setUntil(e.target.value)} required />
      </div>

      <div>
        <Label htmlFor={`${uid}-scan`}>{t("dismissalScan")}</Label>
        <input
          key={upload.inputKey}
          id={`${uid}-scan`}
          type="file"
          accept={DOCUMENT_FILE_ACCEPT}
          onChange={upload.onChange}
          className={DOCUMENT_FILE_INPUT_CLASS}
        />
        <p className="mt-1 text-[11px] text-muted-foreground" aria-live="polite">
          {upload.state === "error" ? <span className="text-danger">{upload.error}</span> : upload.statusText(t("docFileHint"), t("docFileUploaded"))}
        </p>
      </div>

      <p className="text-[11px] leading-snug text-muted-foreground">{t("terminateHint")}</p>
      {/* Вход в фирму закрывается вместе с архивом (197) — говорим ДО нажатия.
          Если закрыть его увольнением нельзя или не этому человеку — тоже заранее. */}
      {access ? (
        <p role={access.blocks ? "alert" : "status"} className={access.blocks ? "text-sm text-danger" : "text-[11px] leading-snug text-amber-800 dark:text-amber-200"}>
          {t(access.key)}
        </p>
      ) : (
        <p className="text-[11px] leading-snug text-muted-foreground">{t("terminateAccessHint")}</p>
      )}

      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}

      <div className="flex gap-2">
        <Button type="button" variant="secondary" onClick={onCancel} disabled={pending} className="shrink-0">
          {t("cancel")}
        </Button>
        <Button type="submit" variant="danger" disabled={!canSubmit} loading={pending} className="flex-1">
          {t(scheduled ? "dismissSchedule" : "terminateEmployee")}
        </Button>
      </div>
    </form>
  );
}
