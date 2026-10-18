// Как открыть новое окно или документ по ссылке, когда `window.open` может не
// сработать. Две причины — одна природа:
//   - в оболочке iPhone (Capacitor, WKWebView) `window.open` ВСЕГДА возвращает
//     null: ссылку с адресом система ещё и отдаёт Safari сама
//     (`WebViewDelegationHandler.createWebViewWith`), а пустое окно для печати
//     не открывается вовсе — кнопка молчит;
//   - в браузере попап может заблокировать сам браузер (после `await` iOS Safari
//     так и делает).
// Поэтому в оболочке попап даже не пробуем — иначе второй шаг открыл бы документ
// в Safari дважды (18.10, Marktzugang). В браузере пробуем и смотрим на результат.
// Чистая функция: эффекты (сам `window.open`) приходят колбэком — так её можно
// проверить без окна.

export type OpenPlan = "popup" | "fallback";

/**
 * `native` — страница открыта в оболочке (`isNativeApp()`), `tryPopup` — попытка
 * открыть окно, `true` = окно есть. Возвращает, чем открыли: `popup` — окно
 * открыто и его можно наполнять; `fallback` — окна нет, идти запасным путём
 * (переход `location.assign`, общий путь скачивания).
 */
export function planOpen({ native, tryPopup }: { native: boolean; tryPopup: () => boolean }): OpenPlan {
  if (native) return "fallback";
  return tryPopup() ? "popup" : "fallback";
}
