// Свайп от левого края — «назад» (оболочка, app-shell.tsx). Свой жест нужен только там,
// где у системы его нет: сайт на экране «Домой» iPhone (standalone) — там WebKit «назад»
// от края не даёт.
//
// В приложении KEPwise для iPhone свайп назад даёт сам WebKit
// (`allowsBackForwardNavigationGestures`, mobile/ios/App/App/MainViewController.swift,
// сборка 1.0 (2)), а касание при этом всё равно доходит до страницы. Наш жест срабатывал
// вторым: один свайп — два шага назад (владелец 29.10: «будто я 2 раза назад нажал»).
// Во вкладке Safari и браузерах Android «назад» от края — тоже системный.

export function edgeSwipeBackAllowed(env: { nativeApp: boolean; standalone: boolean }): boolean {
  return env.standalone && !env.nativeApp;
}
