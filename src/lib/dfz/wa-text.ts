// Текст и адрес WhatsApp для копии DFZ (спек §6.1). Без словаря: шаблоны всех шести
// языков сервер кладёт в пропсы (браузер держит словарь только своего языка), здесь —
// подстановка. Ссылка i-Kfz участвует только в тексте и на сервер не уходит (§13).
import { interpolate } from "@/lib/i18n/interpolate";
import { toE164, waMeUrl } from "./whatsapp";

export type DfzWaTemplates = { withLink: string; noLink: string };

export function dfzWaMessage(
  tpl: DfzWaTemplates,
  p: { name: string; plate: string; link: string },
): string {
  const link = p.link.trim();
  return link
    ? interpolate(tpl.withLink, { name: p.name, plate: p.plate, link })
    : interpolate(tpl.noLink, { name: p.name, plate: p.plate });
}

/** Номер и адрес wa.me; `phone: null` — номера нет, `e164: null` — номер не разобран. */
export function dfzWaTarget(
  phone: string | null | undefined,
  text: string,
): { kind: "no_phone" } | { kind: "unparsed" } | { kind: "ok"; e164: string; url: string } {
  const raw = (phone ?? "").trim();
  if (!raw) return { kind: "no_phone" };
  const e164 = toE164(raw);
  if (!e164) return { kind: "unparsed" };
  return { kind: "ok", e164, url: waMeUrl(e164, text) };
}
