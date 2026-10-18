import { describe, it, expect } from "vitest";
import { suggestKind } from "./reason-map";

describe("suggestKind", () => {
  it("falsche Adresse", () => expect(suggestKind("POD Unstimmigkeit", "Paket an falscher Adresse zugestellt")).toBe("wrong_delivery"));
  it("info по причине", () => expect(suggestKind("Service Qualität – Info", "Beschwerde Zusteller:in")).toBe("information"));
  it("info по одной категории, тире и регистр", () => expect(suggestKind("service qualität - info", "")).toBe("information"));
  it("неизвестное", () => expect(suggestKind("x", "y")).toBeNull());
  it("перевозчик не важен: подсказка та же при любом заказчике (спек П.4)", () =>
    expect(suggestKind("POD Unstimmigkeit", "Paket an falscher Adresse zugestellt")).toBe("wrong_delivery"));
  it("префикс обрезанного текста", () => expect(suggestKind("Produkt und Service", "Umverfügung (online) nicht beachtet – Paket wurde trotzdem")).toBe("redirect_ignored"));
  it("обрезанный текст", () => expect(suggestKind("Zustellung", "Empfänger:in war anwesend, Paket aber nicht")).toBe("not_delivered"));
  it("остальные", () => {
    expect(suggestKind("Zustellung", "Paket nicht am vereinbarten ASE Ort abgestellt")).toBe("ase_place");
    expect(suggestKind("Zustellung", "PaketShop zu weit entfernt")).toBe("parcelshop");
    expect(suggestKind("Abholung", "Keine Abholung")).toBe("pickup");
    expect(suggestKind("POD Unstimmigkeit", "Empfänger:in kennt Name/Adresse nicht, Zustellort in Nachbarschaft unbekannt")).toBe("not_received");
  });
});
