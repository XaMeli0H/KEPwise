// Замечания шага «Находки» блоками: один человек — один блок (письмо аудитора 11.11).
//
// Правило «чей блок» и порядок — в `person-blocks.ts`; здесь только обёртка над прежним
// списком. Карточку замечания не переписываем: решение, «Подробнее» и отмена привязки
// работают так же, как в плоском списке шага «Привязка».
//
// Блок — обычный `<details>`: без JS, с клавиатуры, и раскрытый блок остаётся раскрытым
// после решения (страница перерисовывается, а состояние узла браузер не трогает). Блоки
// свёрнуты: заголовок отвечает на «у кого и сколько», раскрытие — на «что именно».
// Единственный блок раскрыт сразу — сворачивать нечего. `data-keep` — раскрытые блоки
// переживают «Назад» с карточки заправки или машины (`DetailsKeeper` на странице).
import { t, tFormat } from "@/lib/i18n/messages";
import type { FindingRow } from "@/lib/fuel-audit/findings-query";
import { findingBlockId, personBlocks, type FindingBlock } from "@/lib/fuel-audit/person-blocks";
import { FindingList, type FindingListShared } from "./finding-list";

export function FindingBlocks({
  rows,
  listId,
  ...shared
}: FindingListShared & {
  rows: FindingRow[];
  /** Какой это список шага («open», «decided», «late»): один человек бывает в нескольких. */
  listId: string;
}) {
  if (rows.length === 0) return null;
  const { locale, labels, owners } = shared;
  // Владельцы не посчитаны (страница их не подала) — список как был, без блоков.
  if (!owners) return <FindingList rows={rows} empty={null} {...shared} />;

  const plates = new Map([...labels.vehicles].map(([id, v]) => [id, v.plate_number]));
  const blocks = personBlocks(rows, owners, plates);

  const heading = (b: FindingBlock): { title: string; sub: string } => {
    const cards = b.cardIds.map((id) => labels.cards.get(id)?.card_number).filter((x): x is string => Boolean(x));
    const cars = b.vehicleIds.map((id) => plates.get(id)).filter((x): x is string => Boolean(x));
    const o = b.owner;
    if (o.kind === "person") {
      const sub = [...cards, ...cars].join(" · ");
      // Имя не прочиталось — блок тот же, в заголовке его карты и машины.
      return o.name ? { title: o.name, sub } : { title: sub || t(locale, "fuelBlockUnassigned"), sub: "" };
    }
    if (o.kind === "card") {
      const number = (o.cardId ? labels.cards.get(o.cardId)?.card_number : undefined) ?? o.number;
      return { title: `${t(locale, "fcNumber")}: ${number}`, sub: cars.join(" · ") };
    }
    if (o.kind === "vehicle") return { title: plates.get(o.vehicleId) ?? t(locale, "fuelBlockUnassigned"), sub: cards.join(" · ") };
    return { title: t(locale, "fuelBlockUnassigned"), sub: "" };
  };

  return (
    <div className="space-y-2">
      {blocks.map((b) => {
        const { title, sub } = heading(b);
        return (
          <details
            key={b.owner.key}
            id={findingBlockId(listId, b.owner.key)}
            data-keep={`findings-${listId}:${b.owner.key}`}
            open={blocks.length === 1}
            className="group/block scroll-mt-4 rounded-xl border border-border"
          >
            {/* Сетка, а не строка: на телефоне счёт встаёт под имя, а стрелка остаётся справа;
                на широком экране счёт уходит вправо, перед стрелкой. Текст один, без дублей. */}
            <summary className="grid min-h-11 cursor-pointer list-none grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-3 py-2 sm:grid-cols-[minmax(0,1fr)_auto_auto] [&::-webkit-details-marker]:hidden">
              <span className="min-w-0">
                <span className="block text-sm font-semibold break-words">{title}</span>
                {sub && <span className="block text-xs leading-snug tabular-nums text-muted-foreground">{sub}</span>}
              </span>
              <span className="col-start-1 row-start-2 text-xs leading-snug tabular-nums text-muted-foreground sm:col-start-2 sm:row-start-1">
                {tFormat(locale, "fuelStep4Plain", { n: String(b.rows.length) })}
                {b.hard > 0 && (
                  <span className="text-danger">
                    {" · "}
                    {tFormat(locale, "fuelBlockHard", { m: String(b.hard) })}
                  </span>
                )}
              </span>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="col-start-2 row-span-2 row-start-1 size-4 shrink-0 text-muted-foreground transition-transform group-open/block:rotate-180 sm:col-start-3 sm:row-span-1" aria-hidden="true">
                <path d="m6 9 6 6 6-6" />
              </svg>
            </summary>
            <div className="border-t border-border p-2">
              <FindingList rows={b.rows} empty={null} {...shared} blockPerson={b.owner.kind === "person" ? b.owner.name : null} />
            </div>
          </details>
        );
      })}
    </div>
  );
}
