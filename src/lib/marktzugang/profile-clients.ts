// src/lib/marktzugang/profile-clients.ts — заказчики в профиле Marktzugang:
// галочки пресетов перевозчиков и поле «другие». No I/O.
//
// Сохранение профиля не должно переписывать то, что фирма вписала сама: галочка
// ставится только на точное совпадение всей записи с пресетом («DPD»), а
// «DPD Deutschland» или «Deutsche Post DHL» остаются текстом как есть. Одно
// исключение — прежний текст «GLS Germany» (до v2 форма просила полное
// название): он ставит галочку GLS, а значение галочки — сама запись, поэтому
// сохранение без правок её не меняет.
import { LEGACY_LIST_CLIENT } from "@/lib/org/client-legacy";
import { hasClient } from "./trackers";

export type ClientBox = { value: string; label: string; checked: boolean };

export function clientsView(clients: readonly string[], presets: readonly string[]): { boxes: ClientBox[]; other: string[] } {
  const rest = clients.map((c) => c.trim().toUpperCase()).filter(Boolean);
  const taken = new Set<number>();
  const boxes = presets.map((label) => {
    const code = label.toUpperCase();
    let i = rest.findIndex((c, k) => !taken.has(k) && c === code);
    if (i < 0 && code === LEGACY_LIST_CLIENT) i = rest.findIndex((c, k) => !taken.has(k) && hasClient([c], code));
    if (i >= 0) taken.add(i);
    return { value: i >= 0 ? rest[i] : code, label, checked: i >= 0 };
  });
  return { boxes, other: rest.filter((_, k) => !taken.has(k)) };
}

/** Заказчики из формы: значения отмеченных галочек и «другие» через запятую. */
export function clientsFromForm(known: readonly string[], other: string): string[] {
  const free = other
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);
  return [...known.map((c) => c.trim()).filter(Boolean), ...free];
}
