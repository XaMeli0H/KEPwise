// «Обновлено 3 мин назад» — одно место для давности на экране карты.
// Без I/O и без словаря: подписи приходят ключами, переводит вызывающий.

export type AgoKey = "kgAgoJustNow" | "kgAgoSec" | "kgAgoMin" | "kgAgoHours";

/** Ключ подписи и число к нему; null — времени нет. */
export function agoParts(iso: string | null, now: Date): { key: AgoKey; n: number } | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const sec = Math.max(0, Math.round((now.getTime() - t) / 1000));
  if (sec < 10) return { key: "kgAgoJustNow", n: 0 };
  if (sec < 60) return { key: "kgAgoSec", n: sec };
  const min = Math.round(sec / 60);
  if (min < 60) return { key: "kgAgoMin", n: min };
  return { key: "kgAgoHours", n: Math.round(min / 60) };
}
