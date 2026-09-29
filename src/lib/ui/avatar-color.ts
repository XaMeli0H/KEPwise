// Цвет аватара-инициалов (редизайн «Команды», 29.09): у каждого человека свой
// цвет, один и тот же на всех экранах и устройствах — из id, а не случайно.
// Фоны средней тёмности: белые инициалы читаются (≥4.5:1) и в тёмной, и в
// светлой теме.

export const AVATAR_COLORS = [
  "#3355c4", // синий
  "#1f7a6d", // бирюзовый
  "#7a44b8", // фиолетовый
  "#a3601f", // медный
  "#2f6f9e", // стальной
  "#b0453f", // кирпичный
  "#4d7a2a", // зелёный
  "#a03f7a", // малиновый
  "#5b5fc7", // индиго
  "#86691c", // оливковый
] as const;

/** Стабильный цвет по ключу (id человека): FNV-1a, без зависимостей. */
export function avatarColor(seed: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return AVATAR_COLORS[(h >>> 0) % AVATAR_COLORS.length];
}

/** Две буквы: имя и фамилия (первое и последнее слово). */
export function avatarInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}
