// «Наш» файл хранилища: путь Storage И адрес нашего Supabase. Одного пути мало — ссылка
// https://чужой-сайт/storage/v1/object/x.pdf (из чата, комментария) иначе уехала бы в
// просмотр KEPwise с нашими кнопками «Поделиться» (подмена содержимого). Путь — с начала:
// /functions/v1/…/storage/v1/object/… на нашем адресе — уже не Storage.
export function isOurStorageUrl(url: URL | string): boolean {
  try {
    // Литерал process.env.NEXT_PUBLIC_* нужен, чтобы Next подставил значение в клиентский код
    const ours = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "");
    const u = typeof url === "string" ? new URL(url) : url;
    return u.origin === ours.origin && u.pathname.startsWith("/storage/v1/object/");
  } catch {
    return false;
  }
}
