"use client";

// Синяя кнопка (чат фирмы, 202; спек § 13.1, Р1). Раньше её рисовал ассистент —
// и только при ключе ИИ у фирмы и праве человека на ИИ: у остальных кнопки не
// было вовсе, а чат исчез бы вместе с ассистентом. Теперь кнопкой владеет этот
// компонент, и он рисуется у любого участника фирмы:
//  * есть ассистент и чат — нажатие раскрывает два лепестка, «Ассистент» и «Чат»;
//  * ассистента нет — кнопка сразу ведёт в чат (одна кнопка не требует двух нажатий);
//  * красная точка — на кнопке и на «Чат» (с числом), когда в активной фирме
//    есть непрочитанное;
//  * на самом /chat кнопки нет — она закрывала бы поле ввода.
//
// Ни одного запроса в оболочке (Р15): цифру компонент спрашивает сам из
// браузера (`chat_unread_counts`, мимо Vercel), не чаще раза в минуту, а живой
// канал открывается в простое и прибавляет сразу.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useDesktopLayout } from "@/lib/layout/use-desktop";
import { useEffect, useRef, useState } from "react";
import { AppIcon } from "@/components/ui/app-icon";
import { AssistantWidget } from "@/components/assistant/assistant-widget";
import { useI18n } from "@/lib/i18n/context";
import { refreshUnread, subscribeChat } from "@/lib/chat/live-client";
import { useChatUnread } from "./use-chat-unread";
import { unreadLabel } from "@/lib/chat/rules";

export function ChatLauncher({
  userId,
  userKey,
  companyId,
  assistantOn,
  canRead = true,
  presence = true,
  assistantScopeNote = null,
}: {
  userId: string;
  userKey: string;
  /** Компания активной организации; null — кабинет платформы без фирмы (чата нет). */
  companyId: string | null;
  assistantOn: boolean;
  /** Провайдер со стороны (наблюдатель, поддержка): «Чат» ведёт на объяснение, канала и счётчика нет. */
  canRead?: boolean;
  /**
   * Отмечаться «в сети» — только участнику фирмы. Поддержка KEPwise читает чат
   * в сессии поддержки, но в «В сети» не показывается (база её и не пустит).
   */
  presence?: boolean;
  /** «Отвечаю по локации X» над полем ассистента в общем виде «Все локации» (07.10). */
  assistantScopeNote?: string | null;
}) {
  const { t } = useI18n();
  const pathname = usePathname();
  const [expanded, setExpanded] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const counts = useChatUnread(userId);
  const unread = companyId ? (counts[companyId] ?? 0) : 0;
  const onChat = pathname === "/chat" || pathname.startsWith("/chat/");
  // На карте KEPgeo на ПК угол карты занят её кнопками (владелец 27.10): синей кнопки нет.
  const desktop = useDesktopLayout();
  const hidden = onChat || (desktop && pathname === "/kepgeo");

  // Переход — лепестки сворачиваются, панель ассистента закрывается.
  const [prevPath, setPrevPath] = useState(pathname);
  if (prevPath !== pathname) {
    setPrevPath(pathname);
    setExpanded(false);
    setAssistantOpen(false);
  }

  // Цифра: при появлении, переходах и возврате во вкладку — не чаще раза в минуту.
  const live = Boolean(companyId) && canRead;
  useEffect(() => {
    if (!live) return;
    void refreshUnread(userId);
  }, [userId, live, pathname]);
  useEffect(() => {
    if (!live) return;
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshUnread(userId);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [userId, live]);

  // Живой канал: новое сообщение — свежая цифра без ожидания минуты. Задержка
  // схлопывает шквал в один запрос; своё сообщение в счёт не идёт (база знает).
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!live || !companyId) return;
    const unsubscribe = subscribeChat(companyId, (e) => {
      if (e.type === "read") return;
      if (debounce.current) clearTimeout(debounce.current);
      debounce.current = setTimeout(() => void refreshUnread(userId, true), 1200);
      // Отметка «в сети» (Presence) — пока вкладка на экране, на любой странице.
    }, undefined, presence ? { presenceKey: userId } : {});
    return () => {
      unsubscribe();
      if (debounce.current) clearTimeout(debounce.current);
    };
  }, [userId, companyId, live, presence]);

  const hasChat = Boolean(companyId);
  if (!hasChat && !assistantOn) return null;

  const dot = unread > 0 && (
    <span
      aria-hidden="true"
      className="absolute -right-0.5 -top-0.5 size-3 rounded-full border-2 border-background bg-red-600"
    />
  );
  // На ПК (lg+) кнопка уходит в правый нижний угол окна: колонка телефона
  // (max-w-lg) там посреди экрана, а таб-бара снизу нет — отступ меньше.
  const fabClass =
    "pointer-events-auto absolute bottom-24 right-4 lg:bottom-6 lg:right-6 flex size-12 items-center justify-center rounded-full bg-accent text-accent-foreground shadow-[0_4px_14px_rgba(37,99,235,0.5)] transition-transform active:scale-90";

  return (
    <>
      {assistantOn && (
        <AssistantWidget
          userKey={userKey}
          open={assistantOpen && !hidden}
          onClose={() => setAssistantOpen(false)}
          scopeNote={assistantScopeNote}
        />
      )}
      {!hidden && (
        <div className="chat-launcher pointer-events-none fixed inset-x-0 bottom-0 z-40 mx-auto w-full max-w-lg lg:inset-x-auto lg:right-0 lg:mx-0 lg:w-auto lg:max-w-none">
          {expanded && (
            // Тап мимо лепестков — свернуть.
            <button
              type="button"
              aria-hidden="true"
              tabIndex={-1}
              className="pointer-events-auto fixed inset-0 cursor-default"
              onClick={() => setExpanded(false)}
            />
          )}
          {expanded && (
            <div className="pointer-events-auto absolute bottom-40 right-4 lg:bottom-22 lg:right-6 flex flex-col items-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setExpanded(false);
                  setAssistantOpen(true);
                }}
                className="flex min-h-11 items-center gap-2 whitespace-nowrap rounded-full border border-border bg-card px-4 text-sm font-medium shadow-lg"
              >
                <AppIcon name="sparkles" className="size-4.5 text-accent" />
                {t("assistantShort")}
              </button>
              <Link
                href="/chat"
                onClick={() => setExpanded(false)}
                className="relative flex min-h-11 items-center gap-2 whitespace-nowrap rounded-full border border-border bg-card px-4 text-sm font-medium shadow-lg"
              >
                <AppIcon name="chat" className="size-4.5 text-accent" />
                {t("chat")}
                {unread > 0 && (
                  <span className="min-w-[1.25rem] rounded-full bg-red-600 px-1.5 text-center text-[11px] font-semibold leading-5 text-white">
                    {unreadLabel(unread)}
                  </span>
                )}
              </Link>
            </div>
          )}

          {assistantOn && hasChat ? (
            <button
              type="button"
              aria-label={t("chatLauncher")}
              aria-expanded={expanded || assistantOpen}
              onClick={() => {
                if (assistantOpen) setAssistantOpen(false);
                else setExpanded((v) => !v);
              }}
              className={fabClass}
            >
              {expanded || assistantOpen ? (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="size-5">
                  <path d="M18 6 6 18" />
                  <path d="m6 6 12 12" />
                </svg>
              ) : (
                <AppIcon name="messages" className="size-5.5" />
              )}
              {!expanded && !assistantOpen && dot}
            </button>
          ) : hasChat ? (
            // Ассистента нет — одна кнопка сразу ведёт в чат.
            <Link href="/chat" aria-label={t("chat")} className={fabClass}>
              <AppIcon name="chat" className="size-5.5" />
              {dot}
            </Link>
          ) : (
            // Кабинет платформы без фирмы: только ассистент, как раньше.
            <button
              type="button"
              aria-label={t("assistTitle")}
              onClick={() => setAssistantOpen((v) => !v)}
              className={fabClass}
            >
              <AppIcon name="sparkles" className="size-5.5" />
            </button>
          )}
        </div>
      )}
    </>
  );
}
