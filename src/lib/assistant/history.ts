// Обрезка истории разговора перед отправкой в Claude: держим хвост из
// MAX_HISTORY сообщений и следим, чтобы срез начинался с user-сообщения.
import type { ChatMessage } from "./chat-types";

export const MAX_HISTORY = 20;

export function trimHistory(history: ChatMessage[]): ChatMessage[] {
  let out = history.slice(-MAX_HISTORY);
  const firstUser = out.findIndex((m) => m.role === "user");
  if (firstUser > 0) out = out.slice(firstUser);
  return out;
}

/**
 * История по режиму чата. «guide» (нет согласия на ИИ): только реплики человека —
 * ответы полного режима могли нести данные фирмы (имена, цифры), а без согласия
 * провайдеру уходит лишь то, что человек набрал сам. «full» — без изменений.
 */
export function historyForMode(mode: "full" | "guide", history: ChatMessage[]): ChatMessage[] {
  return mode === "guide" ? history.filter((m) => m.role === "user") : history;
}
