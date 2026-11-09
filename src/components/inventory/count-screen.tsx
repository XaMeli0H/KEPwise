"use client";

// Экран счёта (спек 6.3, п. 2; макет «Экран счёта»): места вкладками, поиск по
// всему пересчёту, штучная — «На месте» / «Нет» / «В другом месте», по
// количеству — степпер и явная кнопка «Записать» (каждое «+» не пишет
// отметку: протокол не забивается зачёркнутыми, подпись считающего не
// устаревает на каждом нажатии).
//
// Отметка показывается сразу и уходит на сервер через очередь (send-queue):
// без связи она ждёт (и переживает перезагрузку вкладки — sessionStorage),
// плашка «N не отправлено» даёт повтор, уход со страницы предупреждает. Повтор
// с тем же id база не дублирует.
//
// Обновление (прогресс, чужие отметки) — действием refreshCountScreen, а не
// router.refresh(): тот при обрыве связи откатывается на полную загрузку
// страницы, и в подвале экран сменялся страницей «Нет соединения» (C2). Без
// связи и пока в очереди есть неотправленное, обновление не идёт вовсе.
//
// Слепой счёт: «должно быть» вещей по количеству сюда не приходит вовсе —
// страница читает строки с forCounter (столбцов количества нет в данных).
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useLeave } from "@/components/layout/use-leave";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { recordEntry, refreshCountScreen } from "@/lib/actions/inventory-counts";
import { effectiveEntry, type EntryLite } from "@/lib/inventory/count-logic";
import { formatQty, qtyWithUnit } from "@/lib/inventory/labels";
import { AppIcon } from "@/components/ui/app-icon";
import { flatPickerTree } from "@/lib/inventory/place-options";
import { CountAddItem } from "@/components/inventory/count-add-item";
import { CountSheet } from "@/components/inventory/count-sheet";
import { isRepeatAnswer, newClientId, parseQty } from "@/components/inventory/count-ids";
import { createSendQueue, makeSender, type PendingEntry } from "@/components/inventory/send-queue";
import type { CountScreenData, CountScreenLine, CountScreenPlace } from "@/lib/inventory/count-screen-types";

export type { CountScreenLine };

const NONE = "__none__";
const EMPTY: readonly PendingEntry[] = [];
const REFRESH_MS = 15_000;

function toLite(e: PendingEntry, userId: string): EntryLite {
  return {
    id: e.entryId,
    line_id: e.lineId,
    counted_qty: e.qty,
    found_place_id: e.foundPlaceId,
    counted_by: userId,
    counter_name: "",
    is_recount: e.isRecount,
    created_at: e.deviceAt,
  };
}

function isOnline(): boolean {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

export function CountScreen({
  initial,
  initialPlaceId,
  userId,
}: {
  /** Данные первого рендера; дальше экран обновляет их сам (refreshCountScreen). */
  initial: CountScreenData;
  initialPlaceId: string | null;
  userId: string;
}) {
  const { locale, t, tf, tError } = useI18n();
  const leave = useLeave();

  // Сервер прислал новый первый рендер (переход на ту же страницу) — берём его.
  const [data, setData] = useState(initial);
  const [prevInitial, setPrevInitial] = useState(initial);
  if (initial !== prevInitial) {
    setPrevInitial(initial);
    setData(initial);
  }
  const { countId, title, blind, instruction, lines, entries, scopePlaceIds, reviewStarted, role } = data;
  const status = data.status === "review" ? "review" : "counting";

  // ── Очередь отметок ───────────────────────────────────────────────────────
  const [sent, setSent] = useState<PendingEntry[]>([]);
  const [rejected, setRejected] = useState<{ entryId: string; lineId: string; code: string }[]>([]);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Очередь живёт столько же, сколько экран; о её исходах экран узнаёт
  // событиями (отправка идёт вне рендера и не должна держать замыкания React).
  const [ctl] = useState(() => {
    const events = new EventTarget();
    const queue = createSendQueue(
      makeSender(recordEntry, {
        online: () => typeof navigator === "undefined" || navigator.onLine !== false,
        onSent: (e) => events.dispatchEvent(new CustomEvent("sent", { detail: e })),
        // Не обрыв связи — окончательный исход (код отказа или хэш неожиданной
        // ошибки прод-сборки): отметка уходит из очереди с причиной на экране.
        onRejected: (e, err) =>
          events.dispatchEvent(new CustomEvent("rejected", { detail: { entry: e, code: errorCode(err) ?? "error" } })),
      }),
      undefined,
      countId,
    );
    return { queue, events };
  });
  const queue = ctl.queue;
  const pending = useSyncExternalStore(queue.subscribe, queue.snapshot, () => EMPTY);

  // Обновление данных экрана. Никогда не навигация: обрыв связи — просто отказ
  // действия, экран и очередь остаются. Без связи или с неотправленным — не идём
  // (`force` — сразу после успешного добавления вещи: связь только что была).
  const pulling = useRef(false);
  // Уход к обзору уже начат (см. pull) — второй раз не уходим.
  const left = useRef(false);
  const pull = useCallback(
    async (force = false) => {
      if (!isOnline() || pulling.current) return;
      if (!force && queue.pending().length > 0) return;
      pulling.current = true;
      try {
        const next = await refreshCountScreen(countId);
        if (!next || (next.status !== "counting" && next.status !== "review")) {
          // Пересчёт закрыли или аннулировали: счёт окончен — к обзору.
          // К обзору: шаг назад, только если под счётом он и лежит (replace клал его в историю
          // второй раз), иначе заменой адреса. Один раз: опрос и событие «online» могут прийти
          // снова до того, как экран уйдёт, — второй шаг назад увёл бы с обзора.
          if (queue.pending().length === 0 && !left.current) {
            left.current = true;
            leave.returnTo(`/inventory/counts/${countId}`, { maxSteps: 1 });
          }
          return;
        }
        setData(next);
      } catch {
        // нет связи или временный сбой — попробуем при следующем обновлении
      } finally {
        pulling.current = false;
      }
    },
    [countId, queue, leave],
  );

  useEffect(() => {
    const onSent = (ev: Event) => {
      const e = (ev as CustomEvent<PendingEntry>).detail;
      setSent((s) => [...s, e]);
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      refreshTimer.current = setTimeout(() => void pull(), 700);
    };
    const onRejected = (ev: Event) => {
      const { entry, code } = (ev as CustomEvent<{ entry: PendingEntry; code: string }>).detail;
      setRejected((r) => [...r, { entryId: entry.entryId, lineId: entry.lineId, code }]);
    };
    ctl.events.addEventListener("sent", onSent);
    ctl.events.addEventListener("rejected", onRejected);
    return () => {
      ctl.events.removeEventListener("sent", onSent);
      ctl.events.removeEventListener("rejected", onRejected);
    };
  }, [ctl, pull]);

  // Неотправленное прошлой загрузки — сразу в путь; связь вернулась — тоже.
  useEffect(() => {
    void queue.flush();
    const online = () => void queue.flush();
    window.addEventListener("online", online);
    return () => window.removeEventListener("online", online);
  }, [queue]);

  // Прогресс и чужие отметки — раз в 15 с, пока вкладка видна и есть связь.
  // Неотправленное сначала уходит само; обновит экран уже его отправка.
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState !== "visible" || !isOnline()) return;
      if (queue.pending().length > 0) {
        void queue.flush();
        return;
      }
      void pull();
    }, REFRESH_MS);
    return () => {
      clearInterval(id);
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    };
  }, [queue, pull]);

  // Уход со страницы с неотправленным — браузер переспросит. Само обновление
  // экрана навигацией больше не бывает, так что вопрос встаёт только при
  // настоящем уходе (на iPhone Safari его нет — там неотправленное переживёт
  // перезагрузку в sessionStorage и уйдёт при следующем открытии).
  const unsent = pending.length;
  useEffect(() => {
    if (unsent === 0) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [unsent]);

  // ── Отметки: сервер + свои ещё не дошедшие ───────────────────────────────
  const serverIds = useMemo(() => new Set(entries.map((e) => e.id)), [entries]);
  const byLine = useMemo(() => {
    const server: Record<string, EntryLite[]> = {};
    for (const e of entries) (server[e.line_id] ??= []).push(e);
    const local: Record<string, EntryLite[]> = {};
    for (const e of [...sent, ...pending]) {
      if (serverIds.has(e.entryId)) continue;
      const list = (local[e.lineId] ??= []);
      if (!list.some((x) => x.id === e.entryId)) list.push(toLite(e, userId));
    }
    return { server, local };
  }, [entries, sent, pending, serverIds, userId]);

  /** Действующая отметка строки: своя недошедшая — последняя, иначе по серверу. */
  const effective = useCallback(
    (lineId: string): EntryLite | null => {
      const local = byLine.local[lineId];
      if (local?.length) return local[local.length - 1];
      return effectiveEntry(byLine.server[lineId] ?? []);
    },
    [byLine],
  );
  const hasEntry = (lineId: string) => Boolean(byLine.local[lineId]?.length || byLine.server[lineId]?.length);

  // ── Места-вкладки ─────────────────────────────────────────────────────────
  // Места пересчёта, которые человек видит (сервер), и комнаты, заведённые здесь же.
  const [createdPlaces, setCreatedPlaces] = useState<CountScreenPlace[]>([]);
  const places = useMemo<CountScreenPlace[]>(
    () => [...data.places, ...createdPlaces.filter((p) => !data.places.some((x) => x.id === p.id))],
    [data.places, createdPlaces],
  );
  const pickerTree = useMemo(
    () => flatPickerTree(data.multiLocation, places.map((p) => ({ id: p.id, label: p.name }))),
    [data.multiLocation, places],
  );
  const placeName = useMemo(() => {
    const m = new Map<string, string>();
    for (const l of lines) if (l.placeId && l.placeName) m.set(l.placeId, l.placeName);
    for (const p of places) m.set(p.id, p.name);
    return m;
  }, [lines, places]);

  const tabs = useMemo(() => {
    const ids: string[] = [];
    const add = (id: string) => {
      if (!ids.includes(id)) ids.push(id);
    };
    // Сервер уже отдал видимые места рамки в порядке дерева.
    if (scopePlaceIds) scopePlaceIds.forEach(add);
    else [...places].sort((a, b) => a.name.localeCompare(b.name, locale)).forEach((p) => add(p.id));
    // Строки обхода могут стоять и вне области (место заведено на ходу).
    for (const l of lines) add(l.placeId ?? NONE);
    return ids;
  }, [scopePlaceIds, places, lines, locale]);

  const [createdHere, setCreatedHere] = useState<string[]>([]);
  const allTabs = useMemo(() => [...tabs, ...createdHere.filter((id) => !tabs.includes(id))], [tabs, createdHere]);

  const [tab, setTabState] = useState<string>(() => {
    if (initialPlaceId && allTabs.includes(initialPlaceId)) return initialPlaceId;
    const firstOpen = allTabs.find((id) => lines.some((l) => (l.placeId ?? NONE) === id && !hasEntry(l.id)));
    return firstOpen ?? allTabs[0] ?? NONE;
  });
  const setTab = (id: string) => {
    setTabState(id);
    // Вкладка — фильтр того же экрана: адрес заменяем, а не копим в истории,
    // и без запроса к серверу (решение владельца 01.10).
    try {
      const url = new URL(window.location.href);
      if (id === NONE) url.searchParams.delete("place");
      else url.searchParams.set("place", id);
      window.history.replaceState(window.history.state, "", url);
    } catch {
      // адрес — удобство, счёт работает и без него
    }
  };
  const currentPlaceId = tab === NONE ? null : tab;

  // ── Поиск по всему пересчёту ──────────────────────────────────────────────
  const [q, setQ] = useState("");
  const query = q.trim().toLowerCase();
  const visible = useMemo(() => {
    if (query) {
      return lines.filter(
        (l) =>
          l.number.toLowerCase().includes(query) ||
          l.name.toLowerCase().includes(query) ||
          (l.serial ?? "").toLowerCase().includes(query),
      );
    }
    return lines.filter((l) => (l.placeId ?? NONE) === tab);
  }, [lines, query, tab]);

  const tabLines = lines.filter((l) => (l.placeId ?? NONE) === tab);
  const tabDone = tabLines.filter((l) => hasEntry(l.id)).length;
  const allDone = lines.filter((l) => hasEntry(l.id)).length;

  // ── Запись ────────────────────────────────────────────────────────────────
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState(false);
  const [qtyDraft, setQtyDraft] = useState<Record<string, string>>({});
  const [elsewhereFor, setElsewhereFor] = useState<string | null>(null);
  const [elsewherePlace, setElsewherePlace] = useState("");
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<string | null>(null);

  // Пересчёт заново: проверка или возврат из неё (Nachzählung) — отметки идут
  // с признаком is_recount (база ставит его и сама, здесь — для своих недошедших).
  const recountMode = status === "review" || reviewStarted;

  const record = (line: CountScreenLine, qty: number, foundPlaceId: string | null) => {
    if (status === "review" && !reason.trim()) {
      setReasonError(true);
      return;
    }
    setReasonError(false);
    // Тот же ответ ещё раз — не отметка: дубль в протоколе и устаревшая подпись.
    // Сверяем с тем, что на экране, и с самой очередью: она меняется сразу при
    // постановке, так что второй тап того же кадра (экран ещё не перерисован)
    // тоже видит первую отметку.
    const ctx = { linePlaceId: line.placeId, userId, recountMode };
    const queued = queue.pending().filter((e) => e.lineId === line.id).pop();
    const lastQueued = queued
      ? { counted_qty: queued.qty, found_place_id: queued.foundPlaceId, counted_by: userId, is_recount: queued.isRecount }
      : null;
    if (isRepeatAnswer(lastQueued ?? effective(line.id), { qty, foundPlaceId }, ctx)) return;
    setAdded(null);
    queue.enqueue({
      countId,
      entryId: newClientId(),
      lineId: line.id,
      qty,
      foundPlaceId,
      condition: null,
      note: status === "review" ? reason.trim() : "",
      // Поправка на проверке и Nachzählung — осознанный пересчёт: снимает «спор» двух считающих.
      isRecount: recountMode,
      deviceAt: new Date().toISOString(),
    });
    void queue.flush();
  };

  const lineName = (id: string) => lines.find((l) => l.id === id)?.name ?? "";

  return (
    <div className="space-y-3 pb-24">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold leading-snug break-words">{title}</h1>
        </div>
      </div>

      {/* Считающий видит и отмечает только строки своих мест; проверку ведёт руководитель. */}
      {role === "counter" && <p className="rounded-xl bg-muted p-3 text-xs text-muted-foreground">{t("invCountRoleCounter")}</p>}

      {instruction.trim() && (
        <details className="rounded-xl bg-card p-3 text-sm shadow-sm">
          <summary className="cursor-pointer text-xs font-medium text-muted-foreground">
            {t("invCountInstruction")}
          </summary>
          <p className="mt-2 whitespace-pre-line">{instruction}</p>
        </details>
      )}

      {unsent > 0 && (
        <div className="flex items-center gap-2 rounded-xl bg-warning/10 p-3 text-sm text-warning" role="status">
          <AppIcon name="warn" className="size-4 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">{tf("invCountUnsent", { n: unsent })}</span>
            <span className="block text-xs">{t("invCountUnsentHint")}</span>
          </span>
          <button
            type="button"
            onClick={() => void queue.flush()}
            className="min-h-10 shrink-0 rounded-lg border border-current px-3 text-xs font-medium"
          >
            {t("invCountRetry")}
          </button>
        </div>
      )}

      {rejected.map((r) => (
        <div key={r.entryId} className="flex items-start gap-2 rounded-xl bg-danger/10 p-3 text-sm text-danger" role="alert">
          <span className="min-w-0 flex-1">{tf("invCountRejected", { name: lineName(r.lineId), reason: tError(r.code) })}</span>
          <button
            type="button"
            aria-label={t("cancel")}
            onClick={() => setRejected((list) => list.filter((x) => x.entryId !== r.entryId))}
            className="shrink-0 px-1"
          >
            ×
          </button>
        </div>
      ))}

      {added && (
        <p className="rounded-xl bg-success/10 p-3 text-sm" role="status">
          {tf("invCountAdded", { name: added })}
        </p>
      )}

      {status === "review" && (
        <div className="space-y-2 rounded-xl bg-warning/10 p-3 text-sm">
          <p className="text-warning">{t("invCountReviewBanner")}</p>
          <label className="block space-y-1 text-xs text-muted-foreground">
            {t("invCorrectReason")}
            <input
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                if (e.target.value.trim()) setReasonError(false);
              }}
              maxLength={500}
              placeholder={t("invCorrectReasonPlaceholder")}
              className={`min-h-11 w-full rounded-xl border bg-background px-3 text-base ${
                reasonError ? "border-danger" : "border-border"
              }`}
            />
          </label>
          {reasonError && <p className="text-xs text-danger">{t("invErrReasonMissing")}</p>}
        </div>
      )}

      {/* Прогресс: вкладка и весь пересчёт. */}
      <div className="rounded-2xl bg-card p-3 shadow-sm">
        <div className="flex items-baseline justify-between gap-2 text-sm">
          <span className="font-semibold tabular-nums">
            {tf("invCountProgress", { done: query ? allDone : tabDone, total: query ? lines.length : tabLines.length })}
          </span>
          {!query && allTabs.length > 1 && (
            <span className="text-xs tabular-nums text-muted-foreground">
              {tf("invCountProgress", { done: allDone, total: lines.length })}
            </span>
          )}
        </div>
        <ProgressBar done={query ? allDone : tabDone} total={query ? lines.length : tabLines.length} />
      </div>

      {/* Поиск по номеру и названию — по всему пересчёту, не только по месту. */}
      <label className="relative block">
        <span className="sr-only">{t("invCountSearch")}</span>
        <AppIcon name="search" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t("invCountSearchShort")}
          title={t("invCountSearch")}
          className="min-h-12 w-full rounded-xl border border-border bg-card pl-9 pr-3 text-base"
        />
      </label>

      {!query && allTabs.length > 0 && (
        <div className="no-scrollbar -mx-4 overflow-x-auto px-4" role="tablist">
          <div className="flex gap-2 pb-1">
            {allTabs.map((id) => {
              const inTab = lines.filter((l) => (l.placeId ?? NONE) === id);
              const done = inTab.filter((l) => hasEntry(l.id)).length;
              const active = id === tab;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(id)}
                  className={`min-h-10 shrink-0 rounded-full border px-3 text-sm whitespace-nowrap ${
                    active ? "border-transparent bg-accent font-medium text-accent-foreground" : "border-border"
                  }`}
                >
                  {id === NONE ? t("invCountNoPlaceTab") : (placeName.get(id) ?? "—")}
                  {inTab.length > 0 && (
                    <span className={`ml-1.5 text-xs tabular-nums ${active ? "" : "text-muted-foreground"}`}>
                      {done}/{inTab.length}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {query && visible.length === 0 && (
        <p className="rounded-2xl bg-card p-4 text-center text-sm text-muted-foreground shadow-sm">
          {t("invCountSearchNone")}
        </p>
      )}
      {!query && visible.length === 0 && (
        <p className="rounded-2xl bg-card p-4 text-center text-sm text-muted-foreground shadow-sm">
          {t("invCountPlaceEmpty")}
        </p>
      )}

      <ul className="space-y-2">
        {visible.map((line) => {
          const eff = effective(line.id);
          // Из поиска — вещь другого места: «найдено здесь» с текущим местом.
          const foreign = Boolean(query) && currentPlaceId !== null && line.placeId !== currentPlaceId;
          return (
            <li key={line.id} className="space-y-2 rounded-2xl bg-card p-3 shadow-sm">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p className="font-mono text-xs font-semibold text-accent">{line.number}</p>
                  <p className="text-sm font-medium leading-snug break-words">{line.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {[
                      query ? (line.placeId ? placeName.get(line.placeId) : t("invCountNoPlaceTab")) : null,
                      line.placeDetail,
                      line.serial,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  {line.source === "added" && (
                    <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[11px] font-medium text-accent">
                      {t("invLineRecorded")}
                    </span>
                  )}
                  {line.wasMissing && (
                    <span className="rounded-full bg-danger/10 px-2 py-0.5 text-[11px] font-medium text-danger">
                      {t("invStatusMissing")}
                    </span>
                  )}
                </div>
              </div>

              {line.kind === "piece" ? (
                <PieceButtons
                  line={line}
                  eff={eff}
                  foreign={foreign}
                  placeName={placeName}
                  allowMissing={line.source !== "added"}
                  onHere={() => record(line, 1, foreign ? currentPlaceId : null)}
                  onMissing={() => record(line, 0, null)}
                  onElsewhere={() => {
                    setElsewhereFor(elsewhereFor === line.id ? null : line.id);
                    setElsewherePlace("");
                  }}
                />
              ) : (
                <StockStepper
                  line={line}
                  eff={eff}
                  blind={blind}
                  value={qtyDraft[line.id] ?? ""}
                  onChange={(v) => setQtyDraft((d) => ({ ...d, [line.id]: v }))}
                  onRecord={(n) => {
                    record(line, n, foreign ? currentPlaceId : null);
                    setQtyDraft((d) => ({ ...d, [line.id]: "" }));
                  }}
                />
              )}

              {line.source === "added" && (
                <p className="text-xs text-muted-foreground">{t("invCountAddedUndoHint")}</p>
              )}

              {elsewhereFor === line.id && (
                <div className="flex gap-2">
                  <label className="min-w-0 flex-1">
                    <span className="sr-only">{t("invCountPickPlaceElsewhere")}</span>
                    <select
                      value={elsewherePlace}
                      onChange={(e) => setElsewherePlace(e.target.value)}
                      className="min-h-11 w-full rounded-xl border border-border bg-background px-3 text-sm"
                    >
                      <option value="">{t("invCountPickPlaceElsewhere")}</option>
                      {places
                        .filter((p) => p.id !== line.placeId)
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    disabled={!elsewherePlace}
                    onClick={() => {
                      record(line, 1, elsewherePlace);
                      setElsewhereFor(null);
                    }}
                    className="min-h-11 shrink-0 rounded-xl bg-accent px-3 text-sm font-semibold text-accent-foreground disabled:opacity-50"
                  >
                    {t("invCountRecord")}
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <button
        type="button"
        onClick={() => setAdding(true)}
        className="flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-border text-sm font-medium text-muted-foreground"
      >
        <AppIcon name="plus" className="size-4" />
        {t("invCountAddMissing")}
      </button>

      {adding && (
        <CountSheet title={t("invAddItem")} onClose={() => setAdding(false)}>
          <CountAddItem
            countId={countId}
            tree={pickerTree}
            createLocations={data.createLocations}
            placeId={currentPlaceId ?? ""}
            onPlaceCreated={(p) => {
              setCreatedPlaces((list) => (list.some((x) => x.id === p.id) ? list : [...list, { id: p.id, name: p.label }]));
              setCreatedHere((ids) => (ids.includes(p.id) ? ids : [...ids, p.id]));
            }}
            onDone={(name, placeId) => {
              setAdding(false);
              setAdded(name);
              if (!allTabs.includes(placeId)) setCreatedHere((ids) => [...ids, placeId]);
              setTab(placeId);
              setQ("");
              void pull(true);
            }}
            onSearch={(number) => {
              setAdding(false);
              setQ(number);
            }}
          />
        </CountSheet>
      )}
    </div>
  );
}

function ProgressBar({ done, total }: { done: number; total: number }) {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <div
      className="mt-2 h-2 overflow-hidden rounded-full bg-muted"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
    >
      <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${pct}%` }} />
    </div>
  );
}

function PieceButtons({
  line,
  eff,
  foreign,
  placeName,
  allowMissing,
  onHere,
  onMissing,
  onElsewhere,
}: {
  line: CountScreenLine;
  eff: EntryLite | null;
  foreign: boolean;
  placeName: Map<string, string>;
  /** Строке обхода «Нет» не бывает: её снимают «Добавлено по ошибке» (база: added_line_zero). */
  allowMissing: boolean;
  onHere: () => void;
  onMissing: () => void;
  onElsewhere: () => void;
}) {
  const { t, tf } = useI18n();
  const movedTo = eff && eff.counted_qty > 0 && eff.found_place_id && eff.found_place_id !== line.placeId ? eff.found_place_id : null;
  const answer = !eff ? null : eff.counted_qty === 0 ? "no" : movedTo ? "elsewhere" : "here";
  const btn = (active: boolean, tone: "ok" | "no" | "other") =>
    `min-h-12 rounded-xl border px-2 text-sm font-semibold transition-transform duration-100 active:scale-[0.97] ${
      active
        ? tone === "ok"
          ? "border-transparent bg-success text-white"
          : tone === "no"
            ? "border-transparent bg-danger text-white"
            : "border-transparent bg-warning text-white"
        : "border-border bg-background"
    }`;
  return (
    <div className="space-y-1">
      <div className={`grid gap-2 ${allowMissing ? "grid-cols-3" : "grid-cols-2"}`}>
        <button type="button" aria-pressed={answer === "here"} onClick={onHere} className={btn(answer === "here", "ok")}>
          {t(foreign ? "invCountFoundHere" : "invCountBtnHere")}
        </button>
        {allowMissing && (
          <button type="button" aria-pressed={answer === "no"} onClick={onMissing} className={btn(answer === "no", "no")}>
            {t("invCountBtnNo")}
          </button>
        )}
        <button
          type="button"
          aria-pressed={answer === "elsewhere"}
          onClick={onElsewhere}
          className={btn(answer === "elsewhere", "other")}
        >
          {t("invCountBtnElsewhere")}
        </button>
      </div>
      {movedTo && (
        <p className="text-xs text-warning">{tf("invEntryElsewhere", { place: placeName.get(movedTo) ?? "—" })}</p>
      )}
    </div>
  );
}

function StockStepper({
  line,
  eff,
  blind,
  value,
  onChange,
  onRecord,
}: {
  line: CountScreenLine;
  eff: EntryLite | null;
  blind: boolean;
  value: string;
  onChange: (v: string) => void;
  onRecord: (qty: number) => void;
}) {
  const { locale, t, tf } = useI18n();
  const parsed = parseQty(value);
  const step = (d: number) => {
    const base = parsed ?? 0;
    const next = Math.max(0, Math.round((base + d) * 100) / 100);
    onChange(String(next).replace(".", locale === "en" ? "." : ","));
  };
  const stepBtn = "flex size-12 shrink-0 items-center justify-center rounded-xl border border-border bg-background text-xl font-semibold active:scale-[0.97]";
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted-foreground">
        {blind || line.expectedQty === null ? (
          <span className="inline-flex items-center gap-1">
            <AppIcon name="eye" className="size-3.5" />
            {t("invCountSollHidden")}
          </span>
        ) : (
          tf("invCountSoll", { qty: qtyWithUnit(line.expectedQty, line.unit, locale, t) })
        )}
      </p>
      <div className="flex items-center gap-2">
        <button type="button" className={stepBtn} onClick={() => step(-1)} aria-label="−1">
          −
        </button>
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          inputMode="decimal"
          aria-label={t("invCountQtyFound")}
          placeholder={eff ? formatQty(eff.counted_qty, locale) : "0"}
          className="min-h-12 w-full min-w-0 rounded-xl border border-border bg-background px-2 text-center text-lg font-semibold tabular-nums"
        />
        <button type="button" className={stepBtn} onClick={() => step(1)} aria-label="+1">
          +
        </button>
        <button
          type="button"
          disabled={parsed === null || (line.source === "added" && parsed <= 0)}
          onClick={() => parsed !== null && !(line.source === "added" && parsed <= 0) && onRecord(parsed)}
          className="min-h-12 shrink-0 rounded-xl bg-accent px-3 text-sm font-semibold text-accent-foreground disabled:opacity-40"
        >
          {t("invCountRecord")}
        </button>
      </div>
      {eff && (
        <p className="text-xs font-medium text-success">
          {tf("invCountRecorded", { qty: qtyWithUnit(eff.counted_qty, line.unit, locale, t) })}
        </p>
      )}
    </div>
  );
}
