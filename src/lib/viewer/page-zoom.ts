// Страница, увеличенная щипком Safari (ярлык iPhone «Домой», браузер телефона): у неё
// visualViewport.scale > 1. Просмотр гасит жест увеличения страницы (gesturestart/gesturechange) —
// иначе щипок по просмотру увеличил бы страницу и ✕ уехал бы за край экрана. Но если страница
// уже увеличена, гасить нельзя: ✕ может быть за краем, а вернуть страницу к 1 было бы нечем
// (QA U2, 29.11). Касания при увеличенной странице приходят в координатах раскладки, поэтому
// свайп «назад» от края меряем по экрану.

/** Страница не увеличена (с запасом на округление). Без visualViewport — как не увеличена. */
export function pageAtRest(): boolean {
  return (window.visualViewport?.scale ?? 1) <= 1.01;
}

/** Обработчик gesturestart/gesturechange: щипок по просмотру не увеличивает страницу — пока она в 1. */
export function stopPageZoom(e: Event): void {
  if (pageAtRest()) e.preventDefault();
}

/** clientX касания → расстояние от левого края экрана, в точках экрана. */
export function screenX(clientX: number): number {
  const vv = window.visualViewport;
  return vv ? (clientX - vv.offsetLeft) * vv.scale : clientX;
}
