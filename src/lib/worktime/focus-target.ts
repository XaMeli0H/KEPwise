// src/lib/worktime/focus-target.ts — куда вернуть фокус после окна причины, открытого
// при уходе со строки дня.
//
// Строка сохраняется в onBlur; окно причины открывается в том же такте, когда
// document.activeElement — уже <body>, поэтому «запомнить активный элемент» в момент
// открытия окна ничего не даёт. Цель берётся из самого blur: relatedTarget — поле, в
// которое человек ушёл (Tab, Enter → следующая строка). Ушёл в никуда (клик по
// пустому месту) — первое поле этой же строки.
export function blurReturnFocus(related: EventTarget | null, row: Element | null): HTMLElement | null {
  if (related instanceof HTMLElement && related.isConnected && related !== related.ownerDocument.body) return related;
  return row?.querySelector<HTMLElement>("input:not([disabled]), select:not([disabled]), textarea:not([disabled])") ?? null;
}
