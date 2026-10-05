// src/lib/fuel-audit/providers/hoyer-invoice-verify.ts — шлагбаум счёта.
//
// Счёт проверяет себя сам, и это главная причина, по которой он стал первичным
// источником. Пять уровней.
//
// ОТКЛОНЯЕТ файл не всякое расхождение, а только то, что значит «данные
// потеряны или прочитаны неверно» (решение владельца 05.10, см. `blocking`).
// До этого счёт отклонялся целиком на любой копейке — и каждый новый месяц
// приходил с новой: перенос страницы, округление нетто группы, другое название
// продукта в Warengruppensummen, цент НДС. Ни разу это не была ошибка в данных:
// так Hoyer округляет и называет. Остальное теперь — ОГОВОРКА: счёт грузится,
// а человек видит, что не сошлось с печатными итогами.
//
// Деньги строки берём как напечатано — они и есть счёт. Пересчёт служит
// проверкой правдоподобия с допуском ОДИН ЦЕНТ: на настоящем счёте две строки
// из 97 расходятся с точным произведением ровно на цент, и Hoyer это
// оговаривает («Rechnungsdifferenzen … kaufmännischer Rundung»). Точность
// держат уровни 2–5, они сходятся без допуска.
//
// Правило шлагбаума: проверку ведёт НАПЕЧАТАННОЕ, а не то, что мы сумели
// прочитать. Поэтому каждая печатная величина документа (подытог по каждому
// продукту, каждая товарная группа, тождество нетто + налог = брутто) имеет
// свою сверку, а строка, которую разбор не прочитал, сама становится
// расхождением. Пропущенная сверка — это молчаливое «счёт в порядке» на счёте,
// в котором потерялась страница.
import { MICRO, fmtDe, mulMicro, toCents } from "../money";
import type { InvoiceDoc, InvoiceFee, InvoiceRow } from "./hoyer-invoice-doc";

export const ROW_CENT_TOLERANCE = 10_000n;
export const TOTAL_NET_TOLERANCE = 20_000n;
/**
 * Перенос страницы (Übertrag) сверялся БЕЗ допуска, и настоящий счёт клиента
 * отклонился целиком из-за одной копейки: ждали 599,39, напечатано 599,40
 * (прод, 23.09). Перенос у Hoyer считается от точных величин, а мы складываем
 * НАПЕЧАТАННЫЕ строки, уже округлённые до цента, — расхождение в пару копеек
 * тут нормально, и тот же документ его оговаривает («kaufmännische Rundung»).
 *
 * Один евро (решение владельца 23.09, было пять копеек) — не послабление:
 * перенос ловит ПОТЕРЯННУЮ СТРАНИЦУ, а страница счёта стоит сотни евро. Деньги
 * при этом не становятся приблизительными: итог счёта на уровне 5 по-прежнему
 * сходится с точностью до двух копеек, каждая строка — до копейки, итог карты и
 * подытоги — точно. То есть ошибка в рубль не пройдёт мимо: её поймает итог.
 */
export const CARRY_CENT_TOLERANCE = 1_000_000n;
/** Налог документа: цент (см. уровень 5). */
export const VAT_CENT_TOLERANCE = 10_000n;

/**
 * Итог карты и брутто документа — это суммы НАПЕЧАТАННЫХ строк, на обоих
 * настоящих счетах они сошлись до цента по всем 69 картам. Цент — оговорка (вдруг
 * Hoyer однажды округлит иначе), два и больше — отказ: прогон «на излом» показал,
 * что нетто строки, прочитанное на два цента мимо, проходит допуск строки и
 * ловится только здесь.
 */
export const SUM_BLOCK_TOLERANCE = 10_000n;
/**
 * Нетто документа ХРАНИТСЯ и ведёт сверку периода у бухгалтера, поэтому неверно
 * прочитанный `Warenwert` — отказ. Но пересчёт от «литры × цена» расходится с
 * ним на центы (цена напечатана с четырьмя знаками), так что до евро — оговорка:
 * неверно прочитанное число ошибается не на копейки.
 */
export const NET_BLOCK_TOLERANCE = 1_000_000n;

export type VerifyIssue = {
  level: 1 | 2 | 3 | 4 | 5;
  code: string;
  where: string;
  expected: string;
  got: string;
  /** true — счёт отклоняется; false — оговорка, счёт грузится. */
  blocking: boolean;
};

/**
 * Что ОТКЛОНЯЕТ счёт. Вместе эти проверки отвечают на вопросы о том, что мы
 * ЗАПИСЫВАЕМ, и только на них:
 *   • каждая строка прочитана верно — её арифметика «литры × цена» и налог;
 *   • строки у своих карт, то есть у своих машин, — итог каждой карты
 *     («Summe Karte» обязана найтись);
 *   • литры не потерялись — литры карты против суммы её подытогов (Zw.-Summe),
 *     без оглядки на названия: строка с непрочитанными литрами иначе молча
 *     становилась «сбором», и деньги сходились, а расход машины — нет;
 *   • строк ровно столько, сколько напечатано, — брутто документа;
 *   • хранимое нетто документа прочитано верно (см. NET_BLOCK_TOLERANCE).
 * Остальное (подытоги по названию, переносы, товарные группы, НДС, тождество
 * итогов) пересчитывает те же строки другим путём и при целых строках и итогах
 * ничего нового о данных не говорит — зато падает на каждом новом округлении
 * или названии у Hoyer. Это оговорки.
 * Суммы решаются по порогу: SUM_BLOCK_TOLERANCE, NET_BLOCK_TOLERANCE.
 */
const BLOCKING_CODES = new Set([
  "rowNet", "rowGross", "feeGross", "rowUnreadable",
  "cardTotalMissing", "cardLiters", "totalGrossMissing", "totalNetMissing",
]);

const off = (a: bigint, b: bigint, tol = 0n) => (a > b ? a - b : b - a) > tol;
const sum = (xs: bigint[]) => xs.reduce((s, x) => s + x, 0n);

/**
 * Название продукта для сравнения. Подытог печатается «DIESEL», строка —
 * «Diesel»: сравнение с учётом регистра давало три ложных расхождения на
 * правильном счёте. Нормализуем ОДИНАКОВО на всех уровнях.
 */
const normProduct = (s: string) => s.trim().replace(/\s+/g, " ").toUpperCase();

/**
 * Строка и товарная группа называют продукт ПО-РАЗНОМУ (счёт D944824, 16–30.09):
 * в таблице «HVO100 (DIN EN15940» и «AdBlue(R)» — название обрезано по ширине
 * колонки, в Warengruppensummen полное: «HVO 100», «ADBLUE® - AUS32, lose».
 * Сравнение `normProduct` давало группе ноль литров, и правильный счёт
 * отклонялся. Поэтому группу ищем по ключу из одних букв и цифр («®» и «(R)» —
 * знак марки, не название), и одно название должно начинаться с другого.
 *
 * Совпадение целиком важнее совпадения по началу. Если по началу подходят две
 * группы с равной длиной общего ключа — не гадаем: продукт остаётся без группы,
 * и это расхождение «groupForProductMissing», а не тихая привязка к чужой.
 */
const productKey = (s: string) => s.toUpperCase().replace(/\(R\)|®/g, "").replace(/[^A-Z0-9]/g, "");

function groupOfProduct(product: string, groups: InvoiceDoc["groups"]): InvoiceDoc["groups"][number] | null {
  const key = productKey(product);
  if (!key) return null;
  const exact = groups.filter((g) => productKey(g.nameRaw) === key);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return null;
  let best: InvoiceDoc["groups"][number] | null = null;
  let bestLen = 0;
  let tie = false;
  for (const g of groups) {
    const gk = productKey(g.nameRaw);
    if (!gk || !(gk.startsWith(key) || key.startsWith(gk))) continue;
    const len = Math.min(gk.length, key.length);
    if (len > bestLen) { best = g; bestLen = len; tie = false; }
    else if (len === bestLen) tie = true;
  }
  return tie ? null : best;
}

/** Ожидаемый налог строки или сбора от её собственной нетто-суммы. */
const grossOf = (net: bigint, vatRate: bigint) => toCents(mulMicro(net, MICRO + vatRate / 100n));

/** Уровень, на котором расхождение показывают: где строка должна была сработать. */
const UNREADABLE_LEVEL: Record<string, VerifyIssue["level"]> = {
  row: 1, subtotal: 2, carry: 3, group: 4,
};
const UNREADABLE_CODE: Record<string, string> = {
  row: "rowUnreadable", subtotal: "subUnreadable", carry: "carryUnreadable", group: "groupUnreadable",
};

export function verifyInvoiceDoc(doc: InvoiceDoc): VerifyIssue[] {
  const issues: VerifyIssue[] = [];
  const add = (
    level: VerifyIssue["level"], code: string, where: string,
    expected: bigint | string, got: bigint | string,
    blocking = BLOCKING_CODES.has(code),
  ) =>
    issues.push({
      level, code, where,
      expected: typeof expected === "string" ? expected : fmtDe(expected),
      got: typeof got === "string" ? got : fmtDe(got),
      blocking,
    });
  /** Итог карты или документа: копейки — оговорка, больше — потеря строки. */
  const lost = (a: bigint, b: bigint) => off(a, b, SUM_BLOCK_TOLERANCE);

  // ── Уровень 1: строка сама по себе ─────────────────────────────────────────
  for (const b of doc.blocks) {
    for (const r of b.rows) {
      const where = `${r.card} · ${r.date} ${r.time}`;
      const exact = mulMicro(r.liters, r.netPrice);
      const expNet = toCents(exact);
      const expGross = toCents(mulMicro(exact, MICRO + r.vatRate / 100n));
      if (off(expNet, r.net, ROW_CENT_TOLERANCE)) add(1, "rowNet", where, expNet, r.net);
      if (off(expGross, r.gross, ROW_CENT_TOLERANCE)) add(1, "rowGross", where, expGross, r.gross);
    }
    // Сбор — тоже строка счёта: литров у него нет, но своя арифметика есть.
    for (const f of b.fees) {
      const expGross = grossOf(f.net, f.vatRate);
      if (off(expGross, f.gross, ROW_CENT_TOLERANCE)) {
        add(1, "feeGross", `${f.card} · ${f.labelRaw}`.trim(), expGross, f.gross);
      }
    }
  }

  // ── Строки, которые разбор узнал, но не прочитал ────────────────────────────
  for (const u of doc.unreadable) {
    add(UNREADABLE_LEVEL[u.kind] ?? 1, UNREADABLE_CODE[u.kind] ?? "unreadable", u.where, "число", u.raw);
  }

  // ── Уровень 2: блок карты ──────────────────────────────────────────────────
  for (const b of doc.blocks) {
    const rowsOf = (product: string) => b.rows.filter((r) => normProduct(r.productRaw) === normProduct(product));
    for (const st of b.subtotals) {
      const rows = rowsOf(st.productRaw);
      const liters = sum(rows.map((r) => r.liters));
      if (off(liters, st.liters)) add(2, "subLiters", `${b.card} · ${st.productRaw}`, st.liters, liters);
      const net = sum(rows.map((r) => r.net));
      const gross = sum(rows.map((r) => r.gross));
      if (off(net, st.net)) add(2, "subNet", `${b.card} · ${st.productRaw}`, st.net, net);
      if (off(gross, st.gross)) add(2, "subGross", `${b.card} · ${st.productRaw}`, st.gross, gross);
    }
    if (b.subtotals.length === 0) add(2, "subMissing", b.card, "Zw.-Summe", "—");
    // У КАЖДОГО продукта блока свой «Zw.-Summe». Проверка «хоть один подытог
    // есть» пропускала блок с двумя продуктами, где потерялся один подытог:
    // вместе с ним исчезала и сверка его строк.
    const covered = new Set(b.subtotals.map((st) => normProduct(st.productRaw)));
    for (const product of new Set(b.rows.map((r) => normProduct(r.productRaw)))) {
      if (!covered.has(product)) add(2, "subMissingProduct", `${b.card} · ${product}`, "Zw.-Summe", "—");
    }
    // Литры карты — без названий: сумма всех её подытогов против всех её строк.
    // Сверяем, только если подытогов не меньше, чем продуктов: один не
    // прочитался — сравнивать не с чем, это оговорка «подытога нет».
    const productCount = new Set(b.rows.map((r) => normProduct(r.productRaw))).size;
    if (b.subtotals.length > 0 && b.subtotals.length >= productCount) {
      const printed = sum(b.subtotals.map((st) => st.liters));
      const read = sum(b.rows.map((r) => r.liters));
      if (off(printed, read)) add(2, "cardLiters", b.card, printed, read);
    }
    // Итог карты включает сборы.
    const cardNet = sum([...b.rows.map((r) => r.net), ...b.fees.map((f) => f.net)]);
    const cardGross = sum([...b.rows.map((r) => r.gross), ...b.fees.map((f) => f.gross)]);
    if (!b.cardTotal) add(2, "cardTotalMissing", b.card, "Summe Karte", "—");
    else {
      if (off(cardNet, b.cardTotal.net)) add(2, "cardNet", b.card, b.cardTotal.net, cardNet, lost(cardNet, b.cardTotal.net));
      if (off(cardGross, b.cardTotal.gross)) add(2, "cardGross", b.card, b.cardTotal.gross, cardGross, lost(cardGross, b.cardTotal.gross));
    }
  }

  const allRows: InvoiceRow[] = doc.blocks.flatMap((b) => b.rows);
  const allFees: InvoiceFee[] = doc.blocks.flatMap((b) => b.fees);

  // ── Уровень 3: переносы страниц ────────────────────────────────────────────
  for (const carry of doc.carries) {
    // Считаем ПО СТРАНИЦЕ САМОЙ СТРОКИ, а не блока: блок карты переезжает через
    // разрыв страницы, и «страница блока» тогда врёт про половину его строк.
    const net = sum([
      ...allRows.filter((r) => r.page < carry.page).map((r) => r.net),
      ...allFees.filter((f) => f.page < carry.page).map((f) => f.net),
    ]);
    const gross = sum([
      ...allRows.filter((r) => r.page < carry.page).map((r) => r.gross),
      ...allFees.filter((f) => f.page < carry.page).map((f) => f.gross),
    ]);
    if (off(net, carry.net, CARRY_CENT_TOLERANCE)) add(3, "carryNet", `стр. ${carry.page}`, carry.net, net);
    if (off(gross, carry.gross, CARRY_CENT_TOLERANCE)) add(3, "carryGross", `стр. ${carry.page}`, carry.gross, gross);
  }

  // ── Уровень 4: итоги документа ─────────────────────────────────────────────
  const feesNet = sum(allFees.map((f) => f.net));
  const feesGross = sum(allFees.map((f) => f.gross));
  const exactNet = toCents(sum(allRows.map((r) => mulMicro(r.liters, r.netPrice)))) + feesNet;
  const printedGross = sum([...allRows.map((r) => r.gross), ...allFees.map((f) => f.gross)]);

  if (doc.totals.net === null) add(4, "totalNetMissing", "Warenwert (netto)", "число", "—");
  else if (off(exactNet, doc.totals.net, TOTAL_NET_TOLERANCE)) {
    add(4, "totalNet", "Warenwert (netto)", doc.totals.net, exactNet, off(exactNet, doc.totals.net, NET_BLOCK_TOLERANCE));
  }

  if (doc.totals.gross === null) add(4, "totalGrossMissing", "Rechnungsbetrag", "число", "—");
  else if (off(printedGross, doc.totals.gross)) {
    add(4, "totalGross", "Rechnungsbetrag", doc.totals.gross, printedGross, lost(printedGross, doc.totals.gross));
  }

  // Печатные итоги сверяются и МЕЖДУ СОБОЙ: без этого два цента, приписанные к
  // нетто, не ловил никто — ни один из уровней не сравнивал их друг с другом.
  if (doc.totals.net !== null && doc.totals.vat !== null && doc.totals.gross !== null) {
    const identity = doc.totals.net + doc.totals.vat;
    if (off(identity, doc.totals.gross)) {
      add(4, "totalsIdentity", "Warenwert + Umsatzsteuer = Rechnungsbetrag", doc.totals.gross, identity);
    }
  }

  if (doc.groups.length === 0) add(4, "groupsMissing", "Warengruppensummen", "строки", "—");
  // Продукт строки → его товарная группа. Сначала по названию (`groupOfProduct`).
  const groupOf = new Map<string, InvoiceDoc["groups"][number] | null>();
  const products = [...new Set(allRows.map((r) => normProduct(r.productRaw)))];
  for (const product of products) groupOf.set(product, groupOfProduct(product, doc.groups));
  // Название не помогло — по литрам. Hoyer волен назвать группу как угодно, и
  // каждое новое написание не должно отклонять правильный счёт. Привязка по
  // литрам не круговая: у такой группы дальше сверяются нетто и брутто, а
  // потерянная строка разведёт литры, и группа не найдётся. Только однозначно:
  // ровно одна свободная группа с теми же литрами.
  const claimed = new Set([...groupOf.values()].filter(Boolean));
  for (const product of products) {
    if (groupOf.get(product)) continue;
    const liters = sum(allRows.filter((r) => normProduct(r.productRaw) === product).map((r) => r.liters));
    const free = doc.groups.filter((g) => !claimed.has(g) && g.liters === liters);
    if (free.length === 1) { groupOf.set(product, free[0]); claimed.add(free[0]); }
  }
  for (const product of products) {
    // Продукт есть в строках, а товарной группы у него нет: раньше пропавшую
    // группу не проверял никто — обход шёл по списку групп, а не по продуктам.
    if (!groupOf.get(product)) add(4, "groupForProductMissing", product, "Warengruppe", "—");
  }
  for (const g of doc.groups) {
    // Товарная группа сверяется с литрами ПО СВОЕМУ продукту: дизель и AdBlue
    // не складываются (решение 1 фазы 1).
    const rows = allRows.filter((r) => groupOf.get(normProduct(r.productRaw)) === g);
    const liters = sum(rows.map((r) => r.liters));
    if (off(liters, g.liters)) add(4, "groupLiters", `${g.nameRaw}`, g.liters, liters);
    // НЕТТО группы Hoyer считает ТАК ЖЕ, КАК ИТОГ ДОКУМЕНТА: округлением
    // ТОЧНОЙ суммы «литры × цена», а не сложением уже округлённых строк.
    // Измерено на настоящем счёте D926382: напечатано 11 119,84, сумма
    // построчных нетто 11 119,82. Оба числа верны, и сравнение с суммой
    // округлённых строк отклоняло правильный счёт. Допуск — те же два цента,
    // что у итога документа, и по той же причине (округление у эмитента).
    const exactNet = toCents(sum(rows.map((r) => mulMicro(r.liters, r.netPrice))));
    if (off(exactNet, g.net, TOTAL_NET_TOLERANCE)) add(4, "groupNet", `${g.nameRaw}`, g.net, exactNet);
    // БРУТТО — без допуска: на настоящем счёте напечатанное брутто группы
    // (13 232,61) до цента равно сумме напечатанных брутто строк.
    const gross = sum(rows.map((r) => r.gross));
    if (off(gross, g.gross)) add(4, "groupGross", `${g.nameRaw}`, g.gross, gross);
  }
  if (doc.groups.length) {
    // Сборы не принадлежат ни одной товарной группе, поэтому из итога
    // документа их вычитаем: на настоящем счёте нетто групп идёт БЕЗ сборов.
    // ОБЕ СТОРОНЫ здесь — НАПЕЧАТАННЫЕ величины (сумма нетто/брутто групп
    // против `Warenwert`/`Rechnungsbetrag` минус сборы), а не пересчёт по
    // строкам. Обе получены эмитентом одинаково — округлением точной суммы, —
    // поэтому сверяются ТОЧНО, без допуска.
    const groupsNet = sum(doc.groups.map((g) => g.net));
    const groupsGross = sum(doc.groups.map((g) => g.gross));
    if (doc.totals.net !== null && off(groupsNet, doc.totals.net - feesNet)) {
      add(4, "groupsNetTotal", "Warengruppensummen (netto)", doc.totals.net - feesNet, groupsNet);
    }
    if (doc.totals.gross !== null && off(groupsGross, doc.totals.gross - feesGross)) {
      add(4, "groupsGrossTotal", "Warengruppensummen (brutto)", doc.totals.gross - feesGross, groupsGross);
    }
  }

  // ── Уровень 5: НДС ─────────────────────────────────────────────────────────
  // Ставка НЕ ОДНА на документ: заправка за границей идёт под 20 или 23 %, а
  // Maut и мелочь под 7 %. Налог ждём как сумму по ставкам, каждая от своего
  // нетто; ставка первой строки, наложенная на весь документ, отклоняла бы
  // правильный счёт со смешанными ставками.
  //
  // Нетто ставки — округление ТОЧНОЙ суммы «литры × цена» (как у итога и групп),
  // а не сумма округлённых строк. Hoyer же берёт налог от НАПЕЧАТАННОГО нетто
  // («19,00% auf 12.379,34»), а оно и само сходится с пересчётом лишь до двух
  // центов (TOTAL_NET_TOLERANCE). Отсюда допуск в цент: на счёте D944824
  // (16–30.09) пересчёт даёт 2 352,08, напечатано 2 352,07, и правильный счёт
  // отклонялся. Точность налога это не снижает: брутто документа сверяется со
  // строками без допуска, тождество нетто + налог = брутто — тоже.
  const netByRate = new Map<bigint, bigint>();
  for (const r of allRows) netByRate.set(r.vatRate, (netByRate.get(r.vatRate) ?? 0n) + mulMicro(r.liters, r.netPrice));
  for (const f of allFees) netByRate.set(f.vatRate, (netByRate.get(f.vatRate) ?? 0n) + f.net);
  const expVat = sum([...netByRate.entries()].map(([rate, net]) => toCents(mulMicro(toCents(net), rate / 100n))));

  if (doc.totals.vat === null) add(5, "vatMissing", "Umsatzsteuer", "число", "—");
  else if (netByRate.size && off(expVat, doc.totals.vat, VAT_CENT_TOLERANCE)) add(5, "vat", "Umsatzsteuer", doc.totals.vat, expVat);

  return issues;
}
