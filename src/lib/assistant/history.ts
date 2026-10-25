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
 * Режим чата по двум сторонам. Сервер знает согласие (`hasAiConsent`), клиент — что
 * показывает шапка. Клиент прислал `fullMode: false` (думает, что согласия нет, а его уже
 * дали в другой вкладке) — отвечаем без данных: шапка «Без данных фирмы» не должна врать.
 * Поля нет (старые клиенты) — режим решает только согласие, как раньше. Обратный случай
 * (`fullMode: true` без согласия) маршрут отвечает `consent_revoked`.
 */
export function modeFor(hasConsent: boolean, fullMode: unknown): "full" | "guide" {
  return hasConsent && fullMode !== false ? "full" : "guide";
}

const ID_SEGMENT = /^(?:\d{3,}|[0-9a-f-]{16,})$/i;
const maskSegment = (seg: string) => (ID_SEGMENT.test(seg) ? "…" : seg);

/**
 * Путь страницы для режима без данных: сегменты, похожие на id (uuid, числа от трёх
 * цифр, длинные hex-строки), — «…». Id карточки сотрудника в пути — уже ссылка на
 * человека, а без согласия провайдеру уходит только текст вопросов. Раздел и
 * параметры вида (`?view=day`) остаются: по ним модель понимает, где человек.
 */
export function maskPathIds(path: string): string {
  const q = path.indexOf("?");
  const pathname = q === -1 ? path : path.slice(0, q);
  const query = q === -1 ? "" : path.slice(q + 1);
  const maskedPath = pathname.split("/").map(maskSegment).join("/");
  if (q === -1) return maskedPath;
  const maskedQuery = query
    .split("&")
    .map((pair) => {
      const eq = pair.indexOf("=");
      return eq === -1 ? pair : `${pair.slice(0, eq + 1)}${maskSegment(pair.slice(eq + 1))}`;
    })
    .join("&");
  return `${maskedPath}?${maskedQuery}`;
}

/**
 * История по режиму чата. «guide» (нет согласия на ИИ): только реплики человека —
 * ответы полного режима могли нести данные фирмы (имена, цифры), а без согласия
 * провайдеру уходит лишь то, что человек набрал сам. Вопросы сводятся в ОДНО сообщение
 * user: подряд идущие user-сообщения без ответов модель читала бы как один длинный
 * запрос и отвечала на весь список, а здесь явно — прежние лишь контекст, ответ — на
 * последний. «full» — без изменений.
 */
export function historyForMode(mode: "full" | "guide", history: ChatMessage[]): ChatMessage[] {
  if (mode === "full") return history;
  const questions = history.filter((m) => m.role === "user");
  if (questions.length <= 1) return questions;
  const last = questions[questions.length - 1];
  const earlier = questions
    .slice(0, -1)
    .map((m) => `- ${m.content}`)
    .join("\n");
  return [
    {
      role: "user",
      content: `Раньше в этом разговоре я спрашивал:\n${earlier}\n\nСейчас спрашиваю: ${last.content}`,
    },
  ];
}

/**
 * Вопрос «как устроено» (как / где / почему / что будет…) на шести языках. Для таких
 * вопросов маршрут принуждает первый ход к guide_lookup: 25.10 Haiku на проде ответил
 * «не нашёл в справочнике, спроси иначе», не вызвав поиск ни разу, — инструкция в промпте
 * «СНАЧАЛА вызови guide_lookup» для него оказалась не правилом, а пожеланием. Ложное
 * срабатывание на вопросе про данные («где сейчас машина …») стоит один дешёвый вызов.
 */
const GUIDE_QUESTION =
  /(^|[\s«"(])(как|где|куда|почему|зачем|что\s+(такое|значит|будет|делать|если)|можно\s+ли|wie|wo|wohin|warum|wieso|was\s+(ist|passiert|bedeutet)|cum|unde|de\s+ce|ce\s+(este|se\s+întâmplă|înseamnă)|how|where|why|what\s+(is|happens|does)|nasıl|nerede|neden|ne\s+olur|jak|gdzie|dlaczego|co\s+(to|się|oznacza))(?=[\s?,.!:;»")]|$)/iu;

export function isGuideQuestion(text: string): boolean {
  return GUIDE_QUESTION.test(text.trim());
}
