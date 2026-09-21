"use client";

// Общие блоки предпросмотра: их видит и выписка (xlsx), и счёт (PDF).
//
// Почему они вынесены сюда, а не скопированы во второй экран: незнакомые карты и
// короткие имена новых станций — это не «похожие куски вёрстки», а один и тот же
// разговор с человеком. Заведи карту и проверь ещё раз; дай станции имя, которое
// читается в списках. Разойдись эти два места хоть в подписи, хоть в ширине поля —
// и человек решит, что перед ним разные вещи. Расходятся у счёта и выписки только
// шапка, итоги и предупреждения: они и живут каждая у себя.
import { Input } from "@/components/ui/input";

/** Карта в предпросмотре: номер и сколько её строк. Форма одна у обоих планов. */
export type PreviewCard = { cardNumber: string; count: number };

/** Номер карты и сколько её строк. Метка из файла не показывается (21.09). */
export function CardLabel({ card }: { card: PreviewCard }) {
  return (
    <span className="min-w-0">
      <span className="font-medium tabular-nums">{card.cardNumber}</span>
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
              className="shrink-0 text-xs font-medium text-accent underline"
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
 * Новые станции с коротким именем. Имя даётся здесь же: в списках заправок станция
 * «Großbeeren» читается, а полное имя из файла — нет. Пустое поле допустимо.
 *
 * `note` — откуда взялось полное имя. У выписки это очевидно, у счёта нет: там имя
 * печатается по-своему («Wildau (AP)»), и человек должен понимать, что переименовать
 * станцию в счёте он не может — может только дать ей короткое имя здесь.
 */
export function NewStations({
  title,
  stations,
  shortNames,
  onChange,
  placeholder,
  uid,
  note,
}: {
  title: string;
  stations: string[];
  shortNames: Record<string, string>;
  onChange: (raw: string, value: string) => void;
  placeholder: string;
  uid: string;
  note?: string;
}) {
  if (stations.length === 0) return null;
  return (
    <Section title={title} count={stations.length}>
      {note && <p className="mb-2 text-xs text-muted-foreground">{note}</p>}
      <ul className="space-y-2">
        {stations.map((s, i) => (
          <li key={s}>
            <label htmlFor={`${uid}-station-${i}`} className="block text-xs leading-snug text-muted-foreground">
              {s}
            </label>
            <Input
              id={`${uid}-station-${i}`}
              className="mt-1"
              value={shortNames[s] ?? ""}
              onChange={(e) => onChange(s, e.target.value)}
              placeholder={placeholder}
              maxLength={40}
            />
          </li>
        ))}
      </ul>
    </Section>
  );
}
