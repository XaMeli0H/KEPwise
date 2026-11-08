// src/lib/tourenplanung/sheet-pdf.ts — пулы листа недели для PDF.
//
// Пустая группа печатается «—», как на экране (/qa 02.10): по бумаге иначе не
// отличить «никто не отсутствует» от «не выгрузилось». Лист немецкий — подписи тоже.
import { flexPoolLabel, type SheetPools } from "./sheet";

const REASON_DE: Record<string, string> = { vacation: "Urlaub", unpaid: "unbezahlt", parental: "Elternzeit", other: "abwesend", sick: "krank" };

export function pdfPoolRows(pools: SheetPools, dl: (idx: number[]) => string): [string, string][] {
  const group = (label: string, names: string[]): [string, string][] =>
    names.length ? names.map((n): [string, string] => [label, n]) : [[label, "—"]];
  return [
    ...group("Urlaub / Krank", pools.absent.map((a) => `${a.name} (${REASON_DE[a.reason]} ${dl(a.days)})`)),
    ...group("Flex", pools.flex.map((f) => `${f.name} (${flexPoolLabel(f, dl)})`)),
    ...group("Praktikanten", pools.interns.map((i) => `${i.name}${i.with ? ` (mit ${i.with}` : " (ohne Fahrer"}${i.days.length ? ` ${dl(i.days)}` : ""})`)),
  ];
}
