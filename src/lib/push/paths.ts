// Адрес из push — только свой путь (203, нативный push iOS). Та же функция,
// что `sameOriginPath` в `public/sw.js` (воркер — отдельный файл без сборки,
// импортировать оттуда нельзя): «//host» и «/\host» браузер понял бы как чужой
// сайт, абсолютный адрес — тоже чужой. Всё непонятное — чат фирмы.
export function sameOriginPath(raw: unknown): string {
  return typeof raw === "string" && raw.startsWith("/") && !raw.startsWith("//") && !raw.startsWith("/\\") ? raw : "/chat";
}
