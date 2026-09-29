import { avatarColor, avatarInitials } from "@/lib/ui/avatar-color";

/**
 * Круг с инициалами на цвете человека (редизайн 29.09) — там, где нет фото:
 * в «Команде» и в «Сотрудниках». Серый кружок у всех подряд не отличал людей.
 */
export function InitialsAvatar({
  name,
  seed,
  size = 40,
  muted = false,
}: {
  name: string;
  /** Постоянный ключ цвета — id человека, а не имя (имя меняют). */
  seed: string;
  size?: number;
  /** Не вошёл, отключён — приглушённый круг. */
  muted?: boolean;
}) {
  return (
    <span
      aria-hidden
      className={`flex shrink-0 items-center justify-center rounded-full font-semibold text-white ${muted ? "opacity-50" : ""}`}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.36), backgroundColor: avatarColor(seed) }}
    >
      {avatarInitials(name)}
    </span>
  );
}
