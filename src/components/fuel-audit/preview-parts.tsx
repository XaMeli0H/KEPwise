"use client";

// Общие блоки предпросмотра: их видит и выписка (xlsx), и счёт (PDF).
//
// Почему они вынесены сюда, а не скопированы во второй экран: незнакомые карты и
// короткие имена новых станций — это не «похожие куски вёрстки», а один и тот же
// разговор с человеком. Заведи карту и проверь ещё раз; дай станции имя, которое
// читается в списках. Разойдись эти два места хоть в подписи, хоть в ширине поля —
// и человек решит, что перед ним разные вещи. Расходятся у счёта и выписки только
// шапка, итоги и предупреждения: они и живут каждая у себя.

import { actionChipClasses } from "@/components/ui/action-chip";

/** Карта в предпросмотре: номер, второе значение из документа и сколько её строк. Форма одна у обоих планов. */
export type PreviewCard = { cardNumber: string; label?: string; count: number };

/**
 * Номер карты, второе значение из документа и сколько её строк. Второе значение показываем
 * с 07.10 (решение владельца, пересмотр 21.09): фирма, заведшая карты под ним, иначе не
 * узнаёт свою карту в «482856» и не найдёт опечатку в реестре. Вне предпросмотра — нет.
 */
export function CardLabel({ card }: { card: PreviewCard }) {
  const label = card.label?.trim();
  return (
    <span className="min-w-0">
      <span className="font-medium tabular-nums">{card.cardNumber}</span>
      {label && label !== card.cardNumber.trim() ? (
        <span className="tabular-nums text-muted-foreground"> ({label})</span>
      ) : null}
      <span className="text-muted-foreground"> · </span>
      <span className="tabular-nums text-muted-foreground">{card.count}</span>
    </span>
  );
}

export function Pair({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right">{children}</dd>
    </div>
  );
}

export function Section({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children: React.ReactNode;
}) {
  return (
    <section className="border-t border-border pt-3">
      <h2 className="mb-1.5 text-sm font-semibold">
        {title} <span className="tabular-nums text-muted-foreground">· {count}</span>
      </h2>
      {children}
    </section>
  );
}

/**
 * Незнакомые карты со ссылкой «Завести карту». Ссылка открывается в новой вкладке:
 * предпросмотр остаётся на месте, возвращаться к нему не нужно — завёл карту и нажал
 * «Проверить» ещё раз.
 */
export function UnknownCards({
  title,
  cards,
  createLabel,
  recheckHint,
  hrefOf,
}: {
  title: string;
  cards: PreviewCard[];
  createLabel: string;
  recheckHint: string;
  hrefOf: (card: PreviewCard) => string;
}) {
  if (cards.length === 0) return null;
  return (
    <Section title={title} count={cards.length}>
      <ul className="space-y-2 text-sm">
        {cards.map((c) => (
          <li key={c.cardNumber} className="flex flex-wrap items-center justify-between gap-2">
            <CardLabel card={c} />
            <a
              href={hrefOf(c)}
              target="_blank"
              rel="noreferrer"
              className={actionChipClasses("shrink-0")}
            >
              {createLabel}
            </a>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-muted-foreground">{recheckHint}</p>
    </Section>
  );
}

/** Карты, которые программа знает, но держателя у них нет: строки останутся без машины. */
export function CardsWithoutHolder({ title, cards }: { title: string; cards: PreviewCard[] }) {
  if (cards.length === 0) return null;
  return (
    <Section title={title} count={cards.length}>
      <ul className="space-y-1 text-sm">
        {cards.map((c) => (
          <li key={c.cardNumber}>
            <CardLabel card={c} />
          </li>
        ))}
      </ul>
    </Section>
  );
}

/**
 * Новые станции и их короткие имена — только чтобы человек видел, что заведётся.
 * До 05.10 здесь было поле ввода на каждую станцию, и его никто не понимал
 * («что мы тут должны писать?»). Теперь имя составляется само (station-name.ts),
 * а поправить его можно потом: «Договорные цены» → «Станции».
 */
export function NewStations({
  title,
  stations,
  names,
  note,
}: {
  title: string;
  stations: string[];
  /** Короткое имя по полному, как его заведёт загрузка. */
  names: Record<string, string>;
  note: string;
}) {
  if (stations.length === 0) return null;
  return (
    <Section title={title} count={stations.length}>
      <p className="mb-2 text-xs leading-snug text-muted-foreground">{note}</p>
      <ul className="space-y-1.5 text-sm">
        {stations.map((s) => (
          <li key={s}>
            <p className="font-medium">{names[s] || s}</p>
            {names[s] && names[s] !== s && <p className="text-xs leading-snug text-muted-foreground">{s}</p>}
          </li>
        ))}
      </ul>
    </Section>
  );
}
