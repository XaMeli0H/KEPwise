"use client";
// Плавающий ассистент: Siri-шар над таб-баром → компактная панель. Разговор
// живёт в sessionStorage вкладки. Ответы приходят из /api/assistant; запись в
// БД — только через карточку-подтверждение (ProposalCard). Файлы: категорию
// выбирает пользователь кнопками (0 токенов на классификацию).
import { AppIcon } from "@/components/ui/app-icon";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { localToday } from "@/lib/i18n/local-date";
import { useKeyboardInset } from "@/lib/hooks/use-keyboard-inset";
import { useSpeech, speak } from "./use-speech";
import { useAiConsent } from "@/components/ai/ai-consent-provider";
import { ProposalCard, type ProposalOutcome } from "./proposal-card";
import type { AssistantProposal, ChatMessage } from "@/lib/assistant/chat-types";

type Entry =
  | {
      kind: "msg";
      role: "user" | "assistant";
      text: string;
      /** Запросы, которыми посчитан ответ — для «показать, как посчитано». */
      queries?: { sql: string; rowCount: number }[];
    }
  | { kind: "proposal"; proposal: AssistantProposal }
  | { kind: "nav"; text: string; href: string; label: string };

const STORE_KEY = "kepwise-assistant-v1";
// ИИ-подсказки welcome-экрана: кэш на день на пользователя (localStorage) —
// одна дешёвая генерация Haiku в день; при любой ошибке остаются статичные.
const SUGG_KEY = "kepwise-assist-sugg-v1";

function readCachedSuggestions(userKey: string, locale: string): string[] | null {
  try {
    const raw = localStorage.getItem(SUGG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { d?: string; u?: string; l?: string; s?: string[] };
    // День кэша — по часам устройства: с UTC подсказки «вчерашнего» дня
    // жили бы до двух ночи по Берлину.
    const today = localToday();
    // Локаль в ключе: после смены языка вчерашние подсказки на чужом языке
    // не показываем — генерируем заново.
    if (parsed.d !== today || parsed.u !== userKey || parsed.l !== locale) return null;
    return Array.isArray(parsed.s) && parsed.s.length === 3 ? parsed.s : null;
  } catch {
    return null;
  }
}

/**
 * Панель ассистента. Своей кнопки у неё больше нет (чат фирмы, 202): синей
 * кнопкой владеет `ChatLauncher` — он рисуется и у фирмы без ключа ИИ, где
 * ассистента нет, а чат есть. Открывает панель лепесток «Ассистент».
 */
export function AssistantWidget({
  userKey = "",
  open,
  onClose,
  scopeNote = null,
}: {
  userKey?: string;
  open: boolean;
  onClose: () => void;
  /**
   * «Отвечаю по локации X» (07.10): в общем виде «Все локации» ассистент всё
   * ещё отвечает по скрытой активной локации — строка над полем ввода.
   */
  scopeNote?: string | null;
}) {
  const { t, locale } = useI18n();
  const pathname = usePathname();
  // Согласие на ИИ (272): без «Zustimmen» вопрос уходит в режиме справочника — модель
  // видит только его и справочник программы; персональные подсказки и файл — лишь с согласием.
  const { consented, ensure, reask } = useAiConsent();
  // Ленивая загрузка из sessionStorage: содержимое рендерится только в открытой
  // панели (после гидрации), расхождения SSR/клиент не возникает.
  const [entries, setEntries] = useState<Entry[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const raw = sessionStorage.getItem(STORE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as Entry[] | { mode?: string; entries?: Entry[] };
      // Старый формат — голый массив (режима тогда ещё не было: только полный).
      const stored = Array.isArray(parsed) ? { mode: "full", entries: parsed } : parsed;
      // Разговор полного режима, а согласие уже отозвано (другая вкладка, потом
      // перезагрузка): его ответы несут данные фирмы — не поднимаем, начинаем с пустого.
      if (stored.mode === "full" && !consented) return [];
      return Array.isArray(stored.entries) ? stored.entries : [];
    } catch {
      return []; // приватный режим — начинаем с пустого
    }
  });
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  // Прикреплённый файл, ждущий выбора категории кнопками.
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const { supported, listening, denied, toggle, stop: stopSpeech } = useSpeech(locale, setInput);
  // Софт-клавиатура: поднимаем панель сами (iOS fixed-элементы не двигает).
  const kbInset = useKeyboardInset();
  // Согласие отозвали, пока панель жива (Профиль в другой вкладке, повторный диалог):
  // разговор чистим. Ответы полного режима содержат данные фирмы, а история целиком
  // уходит провайдеру со следующим вопросом — уже в режиме без данных.
  const prevConsentedRef = useRef(consented);
  useEffect(() => {
    if (prevConsentedRef.current && !consented) setEntries([]);
    prevConsentedRef.current = consented;
  }, [consented]);
  // Персональные подсказки: из дневного кэша сразу, иначе фон-запрос при открытии.
  const [aiSuggestions, setAiSuggestions] = useState<string[] | null>(() =>
    typeof window === "undefined" ? null : readCachedSuggestions(userKey, locale),
  );
  const suggFetchedRef = useRef(false);
  useEffect(() => {
    // Подсказки уходят к модели с именем человека без клика — только после согласия;
    // после «KI-Funktionen aktivieren» `consented` меняется, и запрос уходит отсюда же.
    if (!open || aiSuggestions || suggFetchedRef.current || !consented) return;
    suggFetchedRef.current = true;
    fetch("/api/assistant/suggestions", { method: "POST" })
      .then(async (res) => {
        if (res.ok) return res.json();
        // Согласие отозвано в другой вкладке: следующий раз спросим заново.
        const data = await res.json().catch(() => null);
        if (data?.error === "aiConsentRequired") suggFetchedRef.current = false;
        return null;
      })
      .then((data) => {
        const s = data?.suggestions;
        if (!Array.isArray(s) || s.length !== 3) return;
        setAiSuggestions(s);
        try {
          localStorage.setItem(
            SUGG_KEY,
            JSON.stringify({ d: localToday(), u: userKey, l: locale, s }),
          );
        } catch {
          /* приватный режим */
        }
      })
      .catch(() => {
        /* остаются статичные подсказки */
      });
  }, [open, aiSuggestions, userKey, locale, consented]);
  // Переход по вкладкам/ссылкам — панель закрывается, чтобы не загораживать
  // контент. Разговор в sessionStorage, ничего не теряется.
  // (Панель закрывает ChatLauncher — он владеет состоянием «открыто».)
  useEffect(() => {
    try {
      // Режим рядом с разговором — по нему при загрузке видно, нёс ли он данные фирмы.
      sessionStorage.setItem(
        STORE_KEY,
        JSON.stringify({ mode: consented ? "full" : "guide", entries }),
      );
    } catch {
      /* ignore */
    }
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [entries, consented]);

  function historyFor(list: Entry[]): ChatMessage[] {
    return list
      .map((e): ChatMessage | null =>
        e.kind === "msg" ? { role: e.role, content: e.text } : null,
      )
      .filter((m): m is ChatMessage => m !== null);
  }

  async function send(text: string, retried = false, base: Entry[] = entries) {
    const clean = text.trim();
    if (!clean || busy) return;
    // Согласие здесь не спрашиваем: без него сервер отвечает по справочнику программы,
    // данные фирмы к модели не уходят.
    // Обрываем распознавание ДО очистки поля — иначе поздний onresult
    // возвращает текст обратно («текст остаётся после отправки»).
    stopSpeech();
    const next: Entry[] = [...base, { kind: "msg", role: "user", text: clean }];
    setEntries(next);
    setInput("");
    setBusy(true);
    try {
      const res = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // fullMode — что думает панель: разошлось с сервером (согласие отозвали в
        // другой вкладке) — 409 без вызова модели, история с данными не уходит.
        body: JSON.stringify({ history: historyFor(next), path: pathname, fullMode: consented }),
      });
      const data = await res.json().catch(() => ({ error: "failed" }));
      if (data.error === "consent_revoked" && !retried) {
        // Разговор полного режима чистим, вопрос возвращаем в поле. Повтор — один раз,
        // с пустой базой: замыкание ещё держит старый разговор.
        setEntries([]);
        setInput(clean);
        setBusy(false);
        // reask() сразу сбрасывает consented (провайдер), ещё до ответа в диалоге.
        if (await reask()) return send(clean, true, []);
        setEntries((cur) => [...cur, { kind: "msg", role: "assistant", text: t("aiConsentDeclinedHint") }]);
        return;
      }
      if (!res.ok || data.error) {
        const key =
          data.error === "ai_limit_reached"
            ? "assistLimit"
            : data.error === "ai_disabled"
              ? "aiDisabledByOrg"
              : data.error === "provider_limit"
              ? "aiProviderLimit"
              : data.error === "prompt_too_long"
              ? "assistPromptTooLong"
              : "assistError";
        setEntries((cur) => [...cur, { kind: "msg", role: "assistant", text: t(key) }]);
        return;
      }
      setEntries((cur) => [
        ...cur,
        ...(data.reply
          ? [
              {
                kind: "msg",
                role: "assistant",
                text: data.reply,
                queries: Array.isArray(data.queries) ? data.queries : undefined,
              } as Entry,
            ]
          : []),
        ...(data.proposals as AssistantProposal[]).map(
          (p): Entry => ({ kind: "proposal", proposal: p }),
        ),
      ]);
    } catch {
      setEntries((cur) => [...cur, { kind: "msg", role: "assistant", text: t("assistError") }]);
    } finally {
      setBusy(false);
    }
  }

  /** Файл прикреплён + выбрана категория. Тяжёлая обработка — только рекламации. */
  async function handleFileCategory(category: "complaint" | "damage" | "import") {
    const file = pendingFile;
    setPendingFile(null);
    if (!file) return;
    if (category === "damage") {
      // Vision повреждений дорогой — обрабатываем один раз, в мастере осмотра.
      setEntries((cur) => [
        ...cur,
        { kind: "nav", text: t("assistDamageHint"), href: "/fleet", label: t("assistOpenFleet") },
      ]);
      return;
    }
    if (category === "import") {
      setEntries((cur) => [
        ...cur,
        { kind: "nav", text: t("assistImportHint"), href: "/import", label: t("assistOpenImport") },
      ]);
      return;
    }
    // Фото бумаги уходит к модели — согласие (272) до отправки; «Nicht jetzt» — файл
    // остаётся прикреплённым, категорию можно выбрать снова.
    if (!(await ensure())) {
      setPendingFile(file);
      return;
    }
    // Рекламация: Haiku извлекает поля → карточка на подтверждение.
    setEntries((cur) => [...cur, { kind: "msg", role: "user", text: `📎 ${file.name}` }]);
    setBusy(true);
    try {
      const fd = new FormData();
      // Фото сжимаем на клиенте (≤1600px, ≤500КБ) — токены vision в разы дешевле,
      // а бумаге больше и не нужно. PDF шлём как есть.
      let payload: Blob = file;
      let name = file.name;
      if (file.type.startsWith("image/")) {
        try {
          const { compressImage } = await import("@/lib/fleet/photo-upload");
          payload = await compressImage(file);
          name = "photo.jpg";
        } catch {
          // не сжалось — шлём оригинал, сервер провалидирует размер/тип
        }
      }
      fd.append("file", payload, name);
      const res = await fetch("/api/assistant/complaint-photo", { method: "POST", body: fd });
      const data = await res.json().catch(() => ({ error: "failed" }));
      if (data.error === "aiConsentRequired") {
        // Отозвал в другой вкладке: диалог снова, файл остаётся прикреплённым.
        setBusy(false);
        setPendingFile(file);
        void reask();
        return;
      }
      if (!res.ok || data.error) {
        const key =
          data.error === "ai_limit_reached"
            ? "assistLimit"
            : data.error === "ai_disabled"
              ? "aiDisabledByOrg"
              : data.error === "provider_limit"
              ? "aiProviderLimit"
              : data.error === "parcel_not_read"
              ? "assistPhotoNoParcel"
              : "assistPhotoFail";
        setEntries((cur) => [...cur, { kind: "msg", role: "assistant", text: t(key) }]);
        return;
      }
      setEntries((cur) => [
        ...cur,
        {
          kind: "msg",
          role: "assistant",
          text: data.missing?.length ? t("assistPhotoPartial") : t("assistPhotoDone"),
        },
        { kind: "proposal", proposal: data.proposal as AssistantProposal },
      ]);
    } catch {
      setEntries((cur) => [...cur, { kind: "msg", role: "assistant", text: t("assistPhotoFail") }]);
    } finally {
      setBusy(false);
    }
  }

  function onProposalDone(outcome: ProposalOutcome) {
    // Исход возвращаем в разговор — на следующем ходу ассистент его видит.
    const text =
      outcome === "saved"
        ? `✓ ${t("assistSaved")}`
        : outcome === "failed"
          ? t("error")
          : t("assistCancelled");
    setEntries((cur) => [...cur, { kind: "msg", role: "assistant", text }]);
  }

  return (
    <>
      {open && (
        // pointer-events-none на обёртке: прозрачная зона (в т.ч. под шаром)
        // не должна перехватывать клики — иначе ассистент не закрыть.
        <div
          className="assistant-panel pointer-events-none fixed inset-x-0 bottom-0 z-40 mx-auto w-full max-w-lg px-2 pb-40 lg:inset-x-auto lg:right-4 lg:mx-0 lg:w-[28rem] lg:max-w-none lg:pb-24"
          // Клавиатура открыта: панель встаёт прямо над ней (вместо pb-40 под таб-бар).
          // На ПК (lg+) панель прижата к правому краю окна, снизу pb-24 — над кнопкой в углу
          style={kbInset > 0 ? { paddingBottom: kbInset + 8 } : undefined}
        >
          {/* Разговор разросся — панель раскрывается почти на весь экран;
              пустой чат — «полэкрана» под welcome-герой */}
          <div
            className={`pointer-events-auto flex min-h-64 flex-col rounded-2xl border border-border bg-card shadow-xl transition-[height,max-height] duration-300 ${
              entries.length >= 4
                ? "h-[calc(100dvh-11rem)]"
                : entries.length === 0
                  ? "h-[50dvh]"
                  : "max-h-[60dvh]"
            }`}
            style={kbInset > 0 ? { maxHeight: `calc(100dvh - ${kbInset + 24}px)` } : undefined}
          >
            <div className="border-b border-border px-4 py-2">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold"><AppIcon name="sparkles" className="inline size-4 -translate-y-px" /> {t("assistTitle")}</p>
                <button
                  type="button"
                  onClick={() => setEntries([])}
                  className="text-xs text-muted-foreground hover:underline"
                >
                  {t("assistNewChat")}
                </button>
              </div>
              {/* Режим без данных фирмы: человек должен видеть, что ИИ знает только
                  справочник, и одним касанием перейти в полный режим. */}
              {!consented && (
                <div className="mt-1 flex items-center justify-between gap-2">
                  <p className="min-w-0 text-[11px] leading-snug text-muted-foreground">{t("assistGuideModeNote")}</p>
                  <button
                    type="button"
                    onClick={() => void ensure()}
                    className="relative shrink-0 rounded-full bg-accent px-3 py-1 text-[11px] font-medium text-accent-foreground before:absolute before:inset-x-0 before:-top-1 before:-bottom-4 before:content-['']"
                  >
                    {t("assistGuideModeEnable")}
                  </button>
                </div>
              )}
            </div>
            <div ref={listRef} className="flex-1 space-y-2 overflow-y-auto p-3">
              {entries.length === 0 && (
                <div className="flex h-full flex-col items-center justify-center gap-3 px-4 text-center">
                  <div className="flex size-14 items-center justify-center rounded-full bg-accent/15 text-accent">
                    <AppIcon name="sparkles" className="size-7" />
                  </div>
                  <p className="text-base font-semibold">{t("assistHint")}</p>
                  {/* Без согласия (272) — общие подсказки по справочнику: персональные зовут
                      модель с именем человека. После «Zustimmen» эффект выше запросит свои. */}
                  <div className="mt-1 flex w-full max-w-72 flex-col items-stretch gap-1.5">
                    {(!consented
                      ? [t("assistGuideSuggestion1"), t("assistGuideSuggestion2"), t("assistGuideSuggestion3")]
                      : (aiSuggestions ?? [t("assistSuggestion1"), t("assistSuggestion2"), t("assistSuggestion3")])
                    ).map((text) => (
                      <button
                        key={text}
                        type="button"
                        disabled={busy}
                        onClick={() => send(text)}
                        className="rounded-full border border-border bg-background px-3 py-2 text-xs text-foreground/80 transition-colors hover:bg-muted disabled:opacity-50"
                      >
                        {text}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {entries.map((e, i) =>
                e.kind === "nav" ? (
                  <div key={i} className="max-w-[85%] rounded-xl bg-muted px-3 py-2 text-sm">
                    <p className="whitespace-pre-wrap">{e.text}</p>
                    <Link
                      href={e.href}
                      onClick={onClose}
                      className="mt-2 inline-block rounded-full bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground"
                    >
                      {e.label} →
                    </Link>
                  </div>
                ) : e.kind === "msg" ? (
                  <div
                    key={i}
                    className={`max-w-[85%] rounded-xl px-3 py-2 text-sm ${
                      e.role === "user" ? "ml-auto bg-accent/15" : "bg-muted"
                    }`}
                  >
                    {/* markdown запрещён промптом; страховка — вырезаем ** и ## */}
                    <p className="whitespace-pre-wrap">
                      {e.role === "assistant" ? e.text.replace(/\*\*|^#+\s?/gm, "") : e.text}
                    </p>
                    {e.role === "assistant" && e.text.length > 1 && (
                      <button
                        type="button"
                        aria-label={t("assistSpeak")}
                        onClick={() => speak(e.text, locale)}
                        className="mt-1.5 flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                      >
                        <svg
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          className="size-3.5"
                        >
                          <path d="M11 5 6 9H2v6h4l5 4V5z" />
                          <path d="M15.5 8.5a5 5 0 0 1 0 7" />
                          <path d="M18.8 5.5a9.5 9.5 0 0 1 0 13" />
                        </svg>
                      </button>
                    )}
                    {/* «Как посчитано» — свёрнуто. Человек принимает решения по
                        этим цифрам, и возможность проверить одну из них решает
                        доверие ко всем остальным. Развёрнутым по умолчанию быть
                        не может: окошко маленькое, а SQL мало кому нужен. */}
                    {e.role === "assistant" && e.queries && e.queries.length > 0 && (
                      <details className="mt-2 border-t border-border/60 pt-1.5">
                        <summary className="cursor-pointer text-[11px] text-muted-foreground">
                          {t("assistHowCounted")}
                        </summary>
                        {e.queries.map((q, qi) => (
                          <pre
                            key={qi}
                            className="mt-1.5 overflow-x-auto whitespace-pre-wrap break-words rounded-lg bg-background/70 p-2 text-[10.5px] leading-snug text-muted-foreground"
                          >
                            {q.sql}
                          </pre>
                        ))}
                      </details>
                    )}
                  </div>
                ) : (
                  <ProposalCard key={e.proposal.id} proposal={e.proposal} onDone={onProposalDone} />
                ),
              )}
              {busy && <p className="animate-pulse text-xs text-muted-foreground">…</p>}
            </div>
            {/* Файл прикреплён: категорию выбирает пользователь — 0 токенов */}
            {pendingFile && (
              <div className="border-t border-border p-2">
                <p className="mb-1.5 truncate text-xs text-muted-foreground">
                  <AppIcon name="file" className="inline size-3.5 -translate-y-px" /> {pendingFile.name} — {t("assistWhatIsIt")}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleFileCategory("complaint")}
                    className="min-h-9 rounded-full bg-accent px-3 text-xs font-medium text-accent-foreground"
                  >
                    {t("assistCatComplaint")}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleFileCategory("damage")}
                    className="min-h-9 rounded-full bg-muted px-3 text-xs font-medium"
                  >
                    {t("assistCatDamage")}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleFileCategory("import")}
                    className="min-h-9 rounded-full bg-muted px-3 text-xs font-medium"
                  >
                    {t("assistCatImport")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingFile(null)}
                    className="min-h-9 rounded-xl px-3 text-xs text-muted-foreground"
                  >
                    {t("cancel")}
                  </button>
                </div>
              </div>
            )}
            {scopeNote && (
              <p className="truncate border-t border-border px-3 pt-1.5 text-xs text-muted-foreground">
                <AppIcon name="grid" className="inline size-3.5 -translate-y-px" /> {scopeNote}
              </p>
            )}
            <div className={`flex items-center gap-2 p-2 ${scopeNote ? "" : "border-t border-border"}`}>
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif,application/pdf"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) setPendingFile(f);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                aria-label={t("assistAttach")}
                disabled={busy}
                onClick={() => fileRef.current?.click()}
                className="flex size-11 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-4.5">
                  <path d="m21.4 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
                </svg>
              </button>
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") send(input);
                }}
                placeholder={t("assistPlaceholder")}
                className="min-h-11 w-full min-w-0 flex-1 rounded-xl border border-border bg-background px-3 text-sm"
              />
              {supported && (
                <button
                  type="button"
                  onClick={toggle}
                  aria-label={t("assistTitle")}
                  className={`flex size-11 shrink-0 items-center justify-center rounded-xl transition-colors ${
                    listening
                      ? "animate-pulse bg-danger/15 text-danger"
                      : denied
                        ? "bg-muted text-muted-foreground/40"
                        : "bg-muted text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-4.5">
                    <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                    <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                    <line x1="12" x2="12" y1="19" y2="22" />
                  </svg>
                </button>
              )}
              <button
                type="button"
                disabled={busy || !input.trim()}
                onClick={() => send(input)}
                className="flex size-11 shrink-0 items-center justify-center rounded-full bg-accent text-accent-foreground disabled:opacity-50"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-4.5">
                  <path d="m5 12 7-7 7 7" />
                  <path d="M12 19V5" />
                </svg>
              </button>
            </div>
            {denied && (
              <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
                {t("micDenied")}
              </p>
            )}
          </div>
        </div>
      )}
    </>
  );
}
