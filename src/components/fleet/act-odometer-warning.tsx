"use client";

// Предупреждение у поля пробега в акте передачи (владелец 05.10, KW BL 421: «1 111 395»
// вместо «111 395» встало в подписанный акт). Не запрет — подтверждение галочкой прямо
// у поля, ДО подписей: подписывают уже сверенное число, а не узнают о скачке на кнопке
// «Завершить», когда обе подписи стоят под другим числом.
//
// Галочка привязана к числу: поменял число — подтверждай заново. Иначе «подтвердил
// 112 000, потом дописал лишнюю цифру» проходило бы молча.
import { useI18n } from "@/lib/i18n/context";
import { interpolate } from "@/lib/i18n/interpolate";
import { formatNumber } from "@/lib/i18n/datetime";
import { actOdometerWarning } from "@/lib/fleet/odometer-rules";

/** Нужна ли галочка для этого числа — то же правило, что рисует предупреждение. */
export function actOdometerNeedsConfirm(km: string, current: number | null | undefined): boolean {
  return actOdometerWarning(Number(km), current) !== null;
}

export function ActOdometerWarning({
  km,
  current,
  confirmedFor,
  onConfirm,
}: {
  km: string;
  current: number | null | undefined;
  /** Число, которое человек уже подтвердил; null — не подтверждал. */
  confirmedFor: string | null;
  onConfirm: (km: string | null) => void;
}) {
  const { t, locale } = useI18n();
  const warning = actOdometerWarning(Number(km), current);
  if (!warning || current == null) return null;

  const text =
    warning === "jump"
      ? interpolate(t("odoActWarnJump"), {
          diff: formatNumber(Math.round(Number(km)) - current, locale),
          current: formatNumber(current, locale),
        })
      : interpolate(t("odoActWarnBelow"), { current: formatNumber(current, locale) });

  return (
    <div role="alert" className="mb-3 mt-1 rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs">
      <p className="leading-snug">{text}</p>
      <label className="mt-2 flex min-h-11 items-center gap-2 font-medium">
        <input
          type="checkbox"
          className="size-5"
          checked={confirmedFor === km}
          onChange={(e) => onConfirm(e.target.checked ? km : null)}
        />
        {t("odoActWarnConfirm")}
      </label>
    </div>
  );
}
