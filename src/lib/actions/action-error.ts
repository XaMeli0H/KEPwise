// src/lib/actions/action-error.ts — ошибка server action с кодом, который
// доезжает до клиента и в прод-сборке.
//
// Next в production заменяет `message` любой ошибки, выброшенной из server
// action, на «The specific message is omitted in production builds…», и
// клиентский `tError(e.message)` показывает «Ошибка» вместо причины. Свойство
// `digest` Next при этом доносит как есть (create-error-handler: «respect the
// original digest»). Поэтому код ошибки кладём в `digest`; на клиенте его
// достаёт `errorCode()` из `@/lib/i18n/action-errors`.
//
// Не "use server": это класс, а не действие.
export class ActionError extends Error {
  readonly digest: string;
  constructor(code: string) {
    super(code);
    this.name = "ActionError";
    this.digest = code;
  }
}
