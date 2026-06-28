import { randomInt } from "node:crypto";

// Случайный читаемый пароль (без похожих символов 0/O, 1/l/I) для нового аккаунта.
export function generatePassword(len = 12): string {
  const chars = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < len; i++) out += chars[randomInt(chars.length)];
  return out;
}
