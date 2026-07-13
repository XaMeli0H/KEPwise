// Генератор TOTP-кода (RFC 6238, SHA-1, 6 цифр, 30 c) для локальных E2E-проверок
// 2FA-гейта раздела «Команда и права»: node scripts/totp.mjs <BASE32_SECRET>
import { createHmac } from "node:crypto";

const secret = process.argv[2];
if (!secret) {
  console.error("usage: node scripts/totp.mjs <BASE32_SECRET>");
  process.exit(1);
}

function base32Decode(input) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of input.replace(/=+$/, "").toUpperCase()) {
    const idx = alphabet.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

const counter = Math.floor(Date.now() / 1000 / 30);
const buf = Buffer.alloc(8);
buf.writeBigUInt64BE(BigInt(counter));
const hmac = createHmac("sha1", base32Decode(secret)).update(buf).digest();
const offset = hmac[hmac.length - 1] & 0x0f;
const code = ((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, "0");
console.log(code);
