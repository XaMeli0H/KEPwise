import { describe, expect, it } from "vitest";
import { clientsFromForm, clientsView } from "./profile-clients";

const PRESETS = ["GLS", "DPD", "Hermes", "DHL", "Amazon", "UPS", "FedEx", "Post"];

/** Сохранение без правок: отмеченные галочки + поле «другие» как есть. */
function resave(clients: string[]): string[] {
  const v = clientsView(clients, PRESETS);
  return clientsFromForm(
    v.boxes.filter((b) => b.checked).map((b) => b.value),
    v.other.join(", "),
  );
}
const norm = (xs: string[]) => [...new Set(xs.map((x) => x.toUpperCase()))].sort();

describe("заказчики профиля: галочки и «другие»", () => {
  it("галочка — только на точное совпадение; «GLS …» — прежнее исключение", () => {
    const v = clientsView(["Deutsche Post DHL", "GLS Germany", "DPD"], PRESETS);
    expect(v.boxes.filter((b) => b.checked).map((b) => b.label)).toEqual(["GLS", "DPD"]);
    expect(v.other).toEqual(["DEUTSCHE POST DHL"]);
  });
  it("сохранение без правок не меняет состав и формулировки", () => {
    const clients = ["Deutsche Post DHL", "GLS Germany", "DPD"];
    expect(norm(resave(clients))).toEqual(norm(clients));
    const more = ["DPD Deutschland", "Amazon Logistics", "dhl"];
    expect(norm(resave(more))).toEqual(norm(more));
  });
  it("«DPD Deutschland» не ставит галочку DPD и остаётся текстом", () => {
    const v = clientsView(["DPD Deutschland", "Amazon Logistics"], PRESETS);
    expect(v.boxes.some((b) => b.checked)).toBe(false);
    expect(v.other).toEqual(["DPD DEUTSCHLAND", "AMAZON LOGISTICS"]);
  });
  it("снятая галочка убирает заказчика; новая — добавляет пресет", () => {
    expect(clientsFromForm(["DPD"], "DEUTSCHE POST DHL")).toEqual(["DPD", "DEUTSCHE POST DHL"]);
    expect(clientsFromForm([], "")).toEqual([]);
  });
  it("пустой профиль — ничего не отмечено", () => {
    const v = clientsView([], PRESETS);
    expect(v.boxes.map((b) => [b.value, b.checked])).toEqual(PRESETS.map((p) => [p.toUpperCase(), false]));
    expect(v.other).toEqual([]);
  });
});
