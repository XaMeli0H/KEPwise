"use client";

// Печать на ленту с телефона: PNG каждой наклейки → приложение Brother iPrint&Label
// (спек 2026-10-07-ptouch-labels § 7). AirPrint с iPhone пересчитывает PDF, и QR перестаёт
// читаться; картинка из приложения Brother сканируется (живая проверка 07.10).
//
// Два шага, потому что iOS пускает `navigator.share` только синхронно в жесте пользователя:
// 1. «Подготовить картинки» — забираем PNG выбранных вещей (до 20 за раз) в `File[]`;
// 2. «Открыть в приложении Brother» — `navigator.share({ files })` прямо в обработчике тапа.
// Не умеет устройство делиться файлами (или отказалось) — кнопки «Скачать картинку» по одной.
// Компонент общий для экрана наклеек и листа печати в карточке вещи.
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { downloadBlob, fileNameFromDisposition } from "@/lib/download/client";
import { useI18n } from "@/lib/i18n/context";

/** Больше за раз не готовим: 20 картинок — около мегабайта, меню «Поделиться» их ещё держит. */
export const BROTHER_SHARE_MAX = 20;

/** Ответы маршрута, после которых профиль на экране устарел. */
const PROFILE_STALE = new Set(["invLblProfileChanged", "invLblProfileGone", "invLblProfileUnsupported"]);

export interface BrotherShareProps {
  items: { id: string }[];
  profile: { id: string; updated_at: string; tape_mm: number; model: string };
  /** Картинки отданы приложению или скачаны — эти вещи можно отмечать «Наклейки наклеены». */
  onDelivered?: (ids: string[]) => void;
  /** Главное действие экрана (телефон): кнопка «Подготовить картинки» выделена. */
  primary?: boolean;
}

interface Prepared {
  key: string;
  ids: string[];
  files: File[];
}

function canShareFiles(files: File[]): boolean {
  return typeof navigator !== "undefined" && typeof navigator.canShare === "function" && navigator.canShare({ files });
}

export function BrotherShare({ items, profile, onDelivered, primary = false }: BrotherShareProps) {
  const { t, tf, tError } = useI18n();
  const router = useRouter();
  const ids = useMemo(() => items.map((i) => i.id), [items]);
  // Другой выбор или другой профиль — прежние картинки уже не те.
  const key = `${profile.id}|${profile.updated_at}|${ids.join(",")}`;
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  // Два тапа в одном кадре видят прежний `progress` (null) — без флага ушли бы два цикла
  // запросов и вдвое больше строк журнала выгрузок.
  const busy = useRef(false);
  const [shareFailed, setShareFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ready = prepared?.key === key ? prepared : null;
  const tooMany = ids.length > BROTHER_SHARE_MAX;
  const shareable = ready !== null && !shareFailed && canShareFiles(ready.files);

  async function prepare() {
    if (busy.current || !ids.length || tooMany) return;
    busy.current = true;
    setError(null);
    setShareFailed(false);
    setPrepared(null);
    setProgress(0);
    const files: File[] = [];
    try {
      for (const [n, id] of ids.entries()) {
        const q = new URLSearchParams({ item: id, profile: profile.id, v: profile.updated_at });
        const res = await fetch(`/api/inventory/labels/png?${q}`, { cache: "no-store" });
        if (!res.ok) {
          const json = (await res.json().catch(() => null)) as { error?: string } | null;
          const code = json?.error ?? "rptErrBuild";
          setError(tError(code));
          if (PROFILE_STALE.has(code)) router.refresh();
          return;
        }
        const blob = await res.blob();
        const name = fileNameFromDisposition(res.headers.get("content-disposition")) ?? `${n + 1}.png`;
        files.push(new File([blob], name, { type: "image/png" }));
        setProgress(n + 1);
      }
      setPrepared({ key, ids, files });
    } catch {
      setError(tError("rptErrNetwork"));
    } finally {
      busy.current = false;
      setProgress(null);
    }
  }

  // Синхронно в обработчике тапа: любой await до share — и iOS откажет (NotAllowedError).
  function share() {
    if (!ready) return;
    setError(null);
    navigator.share({ files: ready.files }).then(
      () => onDelivered?.(ready.ids),
      (e: unknown) => {
        // Человек закрыл меню — его выбор. Иначе — скачивание по одной.
        if ((e as { name?: string })?.name !== "AbortError") setShareFailed(true);
      },
    );
  }

  function download(i: number) {
    if (!ready) return;
    void downloadBlob(ready.files[i], ready.files[i].name).then(() => onDelivered?.([ready.ids[i]]));
  }

  return (
    <div className="space-y-2 rounded-xl border border-border p-3">
      {!ready ? (
        <Button
          className="w-full"
          variant={primary ? "primary" : "secondary"}
          onClick={prepare}
          disabled={!ids.length || tooMany}
          loading={progress !== null}
        >
          {progress !== null
            ? tf("invLblPngPreparing", { done: progress, n: ids.length })
            : tf("invLblPngPrepare", { n: ids.length })}
        </Button>
      ) : shareable ? (
        <>
          <Button className="w-full" onClick={share}>
            {t("invLblPngShare")}
          </Button>
          <p className="text-xs text-muted-foreground" role="status">
            {tf("invLblPngReady", { n: ready.files.length })}
          </p>
        </>
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">{t("invLblPngNoShare")}</p>
          <ul className="space-y-1">
            {ready.files.map((f, i) => (
              <li key={ready.ids[i]}>
                <Button className="w-full" variant="secondary" onClick={() => download(i)}>
                  {tf("invLblPngDownload", { name: f.name })}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {tooMany && (
        <p className="text-xs font-medium text-warning" role="note">
          {tf("invLblPngLimit", { n: ids.length })}
        </p>
      )}
      <p className="text-xs text-muted-foreground">{t("invLblPngHint")}</p>
      {error && (
        <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
