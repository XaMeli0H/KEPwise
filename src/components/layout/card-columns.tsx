// Карточка сотрудника и машины на ПК — блоки в две колонки (спек 03.10, этап 2;
// решение прогулки № 7): порог — ширина САМОЙ панели, не окна: container query
// от 40rem содержимого правой панели SplitView (`lg:@container`). На 1440 px
// панель 636 px — одна колонка во всю ширину; две — от ~1700 px. Ниже lg
// контейнера нет, и `@min-[40rem]:` там не срабатывает никогда — телефон
// получает ровно нынешнюю стопку.
//
// Порядок стопкой = head, left, right, wide — ровно нынешний порядок страницы.
// Отступы блоков — от страницы (у сотрудника `space-y-4` на корне, у машины
// `mb-4` на блоках): обёртки колонок несут `space-y-4`, что при тех же 1rem и
// схлопывании полей даёт прежний ритм пиксель в пиксель (сверено снимками).
// `wide` — длинные блоки (документы, история) на всю ширину после колонок:
// в две колонки у них не должно быть пустого «хвоста» рядом (спек «Плотность»).
// Колонка без единого блока (механик без страховок, штрафов и регламента)
// схлопывается, и соседняя идёт во всю ширину — иначе полпанели пустовало бы.

export function CardColumns({
  className,
  head,
  left,
  right,
  wide,
}: {
  /** Класс корня — страница задаёт свой ритм (`space-y-4` у сотрудника). */
  className?: string;
  /** На всю ширину: действия, плашки, шапка, оглавление. */
  head: React.ReactNode;
  left: React.ReactNode;
  right: React.ReactNode;
  /** На всю ширину после колонок — длинные списки. */
  wide?: React.ReactNode;
}) {
  return (
    <div className={className}>
      {head}
      <div className="card-cols space-y-4 @min-[40rem]:grid @min-[40rem]:grid-cols-2 @min-[40rem]:items-start @min-[40rem]:gap-4 @min-[40rem]:space-y-0 @min-[40rem]:has-[>:empty]:grid-cols-1">
        <div className="space-y-4 empty:hidden">{left}</div>
        <div className="space-y-4 empty:hidden">{right}</div>
      </div>
      {wide}
    </div>
  );
}

/**
 * Блок карточки с якорем для оглавления (`CardToc`). Обёртка без полей и
 * отступов: на телефоне ритм не меняется. С lg — запас сверху под липкое
 * оглавление (`--card-toc-h` ставит само оглавление), чтобы `#якорь` и
 * `scrollIntoView` не прятали заголовок блока под ним.
 */
export function CardBlock({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <div id={id} className="lg:scroll-mt-[calc(var(--card-toc-h,3rem)+0.5rem)]">
      {children}
    </div>
  );
}
