"use client";

// Печать на ленту — ТОЛЬКО с телефона: PNG каждой наклейки → приложение Brother iPrint&Label
// (спек 2026-10-07-ptouch-labels § 7). AirPrint (iPhone и Mac) пересчитывает PDF, и QR
// перестаёт читаться; картинка из приложения Brother сканируется (живые проверки 07.10).
// Других путей печати ленты нет: на компьютере (точный указатель) — строка «печатай с
// телефона», а картинки там можно только скачать.
//
// Два шага, потому что iOS пускает `navigator.share` только синхронно в жесте пользователя:
// 1. «Подготовить картинки» — забираем PNG выбранных вещей (до 100 за раз) в `File[]`:
//    одна вещь — одна наклейка, несколько — ленты по `TAPE_STRIP_MAX` наклеек на картинку
//    в порядке выбора (iPrint&Label вставляет только одну картинку за раз, 07.10);
// 2. «Сохранить картинки» — `navigator.share({ files })` прямо в обработчике тапа.
// Не умеет устройство делиться файлами (или отказалось), или это компьютер (pointer: fine) —
// кнопки «Скачать картинку» по одной.
// Компонент общий для экрана наклеек и листа печати в карточке вещи.
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { downloadBlob, fileNameFromDisposition } from "@/lib/download/client";
import { useI18n } from "@/lib/i18n/context";
import { TAPE_STRIP_MAX } from "@/lib/inventory/ptouch-models";

/** Больше вещей за раз не готовим: 100 — это 10 картинок-лент, меню «Поделиться» их держит. */
export const BROTHER_SHARE_MAX = 100;

/** Ответы маршрута, после которых профиль на экране устарел. */
const PROFILE_STALE = new Set(["invLblProfileChanged", "invLblProfileGone", "invLblProfileUnsupported"]);

export interface BrotherShareProps {
  items: { id: string }[];
  profile: { id: string; updated_at: string; tape_mm: number; model: string };
  /** Картинки отданы приложению или скачаны — эти вещи можно отмечать «Наклейки наклеены». */
  onDelivered?: (ids: string[]) => void;
}

interface Prepared {
  key: string;
  ids: string[];
  files: File[];
  /** Вещи каждой картинки (лента — несколько) — для отметки после скачивания одной. */
  groups: string[][];
}

/** Выбор по порядку — лентами по `TAPE_STRIP_MAX`. */
function chunks(ids: string[]): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < ids.length; i += TAPE_STRIP_MAX) out.push(ids.slice(i, i + TAPE_STRIP_MAX));
  return out;
}

/**
 * Компьютер (мышь/тачпад). Там ленту не печатают, а только скачивают картинки — даже если
 * браузер умеет делиться файлами (Safari/Chrome на macOS и Windows): так обещает строка
 * «Ленту печатай с телефона… С компьютера можно только скачать картинки».
 * Вызывается только после «Подготовить картинки» — на сервере не считается.
 */
function finePointer(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(pointer: fine)").matches === true;
}

function canShareFiles(files: File[]): boolean {
  return typeof navigator !== "undefined" && typeof navigator.canShare === "function" && navigator.canShare({ files });
}

export function BrotherShare({ items, profile, onDelivered }: BrotherShareProps) {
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
  // На компьютере — всегда скачивание по одной, без «Сохранить картинки».
  const shareable = ready !== null && !shareFailed && !finePointer() && canShareFiles(ready.files);

  async function prepare() {
    if (busy.current || !ids.length || tooMany) return;
    busy.current = true;
    setError(null);
    setShareFailed(false);
    setPrepared(null);
    setProgress(0);
    const files: File[] = [];
    const groups = chunks(ids);
    try {
      for (const [n, group] of groups.entries()) {
        // Одна вещь — одиночная наклейка, как раньше; иначе лента с пунктиром разреза.
        const q = new URLSearchParams(ids.length === 1 ? { item: group[0] } : { items: group.join(",") });
        q.set("profile", profile.id);
        q.set("v", profile.updated_at);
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
      setPrepared({ key, ids, files, groups });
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
    void downloadBlob(ready.files[i], ready.files[i].name).then(() => onDelivered?.(ready.groups[i]));
  }

  return (
    <div className="space-y-2 rounded-xl border border-border p-3">
      {/* Компьютер (мышь/тачпад): ленту печатают с телефона — здесь картинки только скачать.
          Через CSS (pointer: fine), а не JS: разметка одна на сервере и в браузере. */}
      <p className="hidden rounded-xl bg-muted p-3 text-sm font-medium pointer-fine:block" data-testid="tape-from-phone">
        {t("invLblTapeFromPhone")}
      </p>
      {!ready ? (
        <Button
          className="w-full"
          onClick={prepare}
          disabled={!ids.length || tooMany}
          loading={progress !== null}
        >
          {progress !== null
            ? tf("invLblPngPreparing", { done: progress, n: chunks(ids).length })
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
              <li key={ready.groups[i].join(",")}>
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
