"use client";

import { useSyncExternalStore } from "react";
import { readUnread, subscribeUnread, unreadRaw } from "@/lib/chat/live-client";

/**
 * Цифры непрочитанного чата по фирмам из памяти вкладки (202). Общие для синей
 * кнопки и панели фирм в шапке: одно место правды, один запрос в минуту.
 */
export function useChatUnread(userId: string): Record<string, number> {
  const raw = useSyncExternalStore(subscribeUnread, () => unreadRaw(userId), () => null);
  return raw ? (readUnread(userId)?.counts ?? {}) : {};
}
