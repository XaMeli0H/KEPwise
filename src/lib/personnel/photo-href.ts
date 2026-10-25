// Постоянный адрес фото сотрудника (25.10): `/employees/<id>/photo?v=<версия>`.
//
// Зачем: подписанная ссылка Storage несёт время выдачи (`iat`), поэтому при каждом
// рендере — и на каждом экземпляре Vercel — она другая, а для браузера другая ссылка
// значит другой файл: фото людей качались заново при каждом открытии списка парка,
// сотрудников, карточки и карты. Свой адрес не меняется, пока не сменилось фото,
// и маршрут отдаёт его с кэшем на сутки (`employees/[id]/photo/route.ts`).
//
// Версия — имя файла: загрузка кладёт фото под новым именем
// (`<время>-<случайное>-photo.jpg`, direct-upload.ts), так что новое фото — новый
// адрес, и старое из кэша не вернётся. Без I/O, годится и клиенту.

/** Версия фото — имя файла в карточке. */
export function photoVersion(photoPath: string): string {
  return photoPath.split("/").pop() ?? "";
}

/** Адрес фото сотрудника для `<img src>`. */
export function employeePhotoHref(employeeId: string, photoPath: string): string {
  return `/employees/${encodeURIComponent(employeeId)}/photo?v=${encodeURIComponent(photoVersion(photoPath))}`;
}
