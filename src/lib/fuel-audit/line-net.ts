// Нетто одной строки заправки — одна функция на все экраны, выгрузки и графики.
//
// Строку, подтверждённую счётом (168), описывают деньги ДОКУМЕНТА: счёт — первичный
// источник, и пересчёт по договорным ценам расходится с ним на центы. До 27.09 так
// считал только итог периода (`summarize` в totals.ts), а список заправок, карточка
// заправки, карточка карты, выгрузка и «Динамика» брали `net_amount`: у фирмы, которая
// грузит счёт и договорных цен не заводит, итог был полным, а каждая строка —
// «Цена не задана», сумма колонки «Нетто» в Excel не сходилась с листом итогов, а
// последняя половина на графике была меньше KPI того же периода (ночной аудит 27.09).
export type LineNetInput = {
  net_amount: number | null;
  doc_statement_id?: string | null;
  doc_net_amount?: number | null;
};

/** Деньги строки из документа (счёт подтвердил строку и дал ей сумму). */
export function isDocPriced(r: LineNetInput): boolean {
  return r.doc_statement_id != null && r.doc_net_amount != null;
}

/** Нетто строки: из счёта, если он её подтвердил, иначе по договорной цене; null — цены нет. */
export function lineNet(r: LineNetInput): number | null {
  if (isDocPriced(r)) return Number(r.doc_net_amount);
  return r.net_amount == null ? null : Number(r.net_amount);
}
