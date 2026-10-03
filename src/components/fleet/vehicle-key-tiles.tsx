// Плитки ключевых цифр машины — только на ПК (спек 03.10, «Плотность»; задача
// 6b): пробег, «до ТО», ближайший срок документа крупно над блоками. Это ПК-вид
// фактов, которые уже есть в шапке и блоках ниже; новых данных плитка не знает,
// на телефоне её нет (`hidden` до lg) — паритет информации держат сами блоки.
//
// Ряд заполняется целиком: `auto-fit` ставит три плитки в одну строку, пока
// каждой хватает минимума, и две — когда не хватает. Минимум 8rem — по замеру:
// самая узкая панель с колонкой списка (1280) даёт ряду 470 px, три плитки по
// 8rem с двумя зазорами — 459 px; от 8.5rem ряд ломается в «2 + дыра».
// Значение НИКОГДА не режется и не переносится: `nowrap` и без `truncate`, размер
// цифры — clamp по ширине окна, снизу ровно 1rem на 1280: там плитка 148 px, и
// «1 000 000 km» (119 px при 18 px) помещается только так (при 1.6vw было бы
// 135 px). Выше окна плитка растёт вдвое быстрее цифры, так что поместившееся
// на 1280 помещается везде. Резать можно подпись, не цифру.

export type VehicleKeyTile = {
  label: string;
  value: string;
  /** Подпись под значением: состояние документа, пояснение. */
  sub?: string;
  /** Жёлтое/красное — как у фактов и бейджей блоков ниже. */
  tone?: "warning" | "danger";
};

const TONE_TEXT: Record<NonNullable<VehicleKeyTile["tone"]>, string> = {
  warning: "text-warning",
  danger: "text-danger",
};
const TONE_RING: Record<NonNullable<VehicleKeyTile["tone"]>, string> = {
  warning: "ring-1 ring-warning/50",
  danger: "ring-1 ring-danger/50",
};

export function VehicleKeyTiles({ tiles }: { tiles: VehicleKeyTile[] }) {
  if (tiles.length === 0) return null;
  return (
    <div className="mb-4 hidden lg:grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-3">
      {tiles.map((tile) => {
        const text = tile.tone ? TONE_TEXT[tile.tone] : "text-muted-foreground";
        return (
          <div
            key={tile.label}
            data-tile=""
            className={`min-w-0 rounded-2xl bg-card px-2.5 py-3 shadow-sm ${tile.tone ? TONE_RING[tile.tone] : ""}`}
          >
            <p className={`truncate text-xs ${text}`}>{tile.label}</p>
            <p
              className="font-semibold tabular-nums whitespace-nowrap leading-tight"
              style={{ fontSize: "clamp(1rem, 2.5vw - 14px, 1.375rem)", whiteSpace: "nowrap" }}
            >
              {tile.value}
            </p>
            {tile.sub && <p className={`mt-0.5 truncate text-xs ${text}`}>{tile.sub}</p>}
          </div>
        );
      })}
    </div>
  );
}
