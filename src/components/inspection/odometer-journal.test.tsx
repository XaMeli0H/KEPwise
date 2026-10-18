// @vitest-environment jsdom
// Журнал одометра свёрнут до трёх строк без действий; исправления — под переключателем.
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import type { OdometerJournalEntry } from "@/lib/inspection/odometer";
import { OdometerJournal } from "./odometer-journal";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/actions/fuel-odometer", () => ({ voidOdometerEntry: async () => ({ ok: true }) }));

const entry = (i: number, over: Partial<OdometerJournalEntry> = {}): OdometerJournalEntry => ({
  id: `e${i}`,
  odometer: 100_000 - i * 100,
  recordedAt: `2026-10-${String(20 - i).padStart(2, "0")}T08:00:00Z`,
  source: "manual",
  voidedAt: null,
  voidReason: "",
  authorName: null,
  recordedBy: null,
  canVoid: true,
  ...over,
});
const many = (n: number) => Array.from({ length: n }, (_, i) => entry(i));

const wrap = (entries: OdometerJournalEntry[], canVoid = true) =>
  render(
    <I18nProvider locale="de" messages={messagesFor("de")}>
      <OdometerJournal entries={entries} canVoid={canVoid} tz="Europe/Berlin" />
    </I18nProvider>,
  );

describe("OdometerJournal", () => {
  it("свёрнут: три строки, ни одного «Stornieren», переключатель с числом", () => {
    wrap(many(5));
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.queryByText("Stornieren")).toBeNull();
    expect(screen.getByRole("button", { name: /Alle anzeigen \(5\) und korrigieren/ })).toBeTruthy();
  });

  it("раскрыт: все строки и «Stornieren» у каждой годной; «Einklappen» возвращает", () => {
    wrap(many(5));
    fireEvent.click(screen.getByRole("button", { name: /Alle anzeigen/ }));
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    expect(screen.getAllByText("Stornieren")).toHaveLength(5);
    fireEvent.click(screen.getByRole("button", { name: /Einklappen/ }));
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.queryByText("Stornieren")).toBeNull();
  });

  it("строки без права аннулирования в раскрытом виде кнопки не получают", () => {
    wrap([entry(0), entry(1, { canVoid: false, source: "telematics" })]);
    fireEvent.click(screen.getByRole("button", { name: /Korrigieren/ }));
    expect(screen.getAllByText("Stornieren")).toHaveLength(1);
  });

  it("три строки и меньше: переключатель называется просто «Korrigieren»", () => {
    wrap(many(3));
    expect(screen.getByRole("button", { name: /^Korrigieren/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Alle anzeigen/ })).toBeNull();
  });

  it("без права: только «Alle anzeigen (N)», исправлений нет даже раскрытым", () => {
    wrap(many(5), false);
    fireEvent.click(screen.getByRole("button", { name: /^Alle anzeigen \(5\) ▾$/ }));
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    expect(screen.queryByText("Stornieren")).toBeNull();
  });

  it("без права и трёх строк: переключателя нет", () => {
    wrap(many(2), false);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
