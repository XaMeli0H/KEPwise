// Подстановка `{name}` в строку перевода. Отдельный модуль без словарей: клиентские
// компоненты берут его, не затаскивая messages.ts (все шесть языков) в бандл браузера.
// split/join, а не replace: в значении могут быть «$&», «$'» — replace понял бы их
// как ссылки на совпадение.
export function interpolate(template: string, params: Record<string, string | number>): string {
  let out = template;
  for (const [k, v] of Object.entries(params)) {
    out = out.split(`{${k}}`).join(String(v));
  }
  return out;
}
