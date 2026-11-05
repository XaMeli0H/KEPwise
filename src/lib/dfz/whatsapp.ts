/** Нормализует номер к E.164 или null, если это не один пригодный номер. */
export function toE164(raw: string, defaultCountry = "+49"): string | null {
  const s = raw.trim();
  if (/[/,]/.test(s)) return null;
  if (s.indexOf("+") !== s.lastIndexOf("+")) return null;
  const stripped = s.replace(/[\s\-.()]/g, "");
  if (!/^\+?\d+$/.test(stripped)) return null;
  if (stripped.includes("+") && !stripped.startsWith("+")) return null;
  let e164: string;
  if (stripped.startsWith("+")) e164 = stripped;
  else if (stripped.startsWith("00")) e164 = "+" + stripped.slice(2);
  else if (stripped.startsWith("0")) e164 = defaultCountry + stripped.slice(1);
  else return null;
  const digits = e164.length - 1;
  if (digits < 8 || digits > 15) return null;
  return e164;
}

export function waMeUrl(e164: string, text: string): string {
  return `https://wa.me/${e164.replace(/\D/g, "")}?text=${encodeURIComponent(text)}`;
}
