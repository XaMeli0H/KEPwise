import { describe, it, expect } from "vitest";
import { suggestKind } from "./reason-map";

describe("suggestKind", () => {
  it("falsche Adresse", () => expect(suggestKind("GLS", "POD Unstimmigkeit", "Paket an falscher Adresse zugestellt")).toBe("wrong_delivery"));
  it("info по причине", () => expect(suggestKind("GLS", "Service Qualität – Info", "Beschwerde Zusteller:in")).toBe("information"));
  it("info по одной категории, тире и регистр", () => expect(suggestKind("gls", "service qualität - info", "")).toBe("information"));
  it("неизвестное", () => expect(suggestKind("GLS", "x", "y")).toBeNull());
  it("другой перевозчик", () => expect(suggestKind("DPD", "POD Unstimmigkeit", "Paket an falscher Adresse zugestellt")).toBeNull());
  it("префикс обрезанного текста", () => expect(suggestKind("GLS", "Produkt und Service", "Umverfügung (online) nicht beachtet – Paket wurde trotzdem")).toBe("redirect_ignored"));
  it("обрезанный текст", () => expect(suggestKind("GLS", "Zustellung", "Empfänger:in war anwesend, Paket aber nicht")).toBe("not_delivered"));
  it("остальные", () => {
    expect(suggestKind("GLS", "Zustellung", "Paket nicht am vereinbarten ASE Ort abgestellt")).toBe("ase_place");
    expect(suggestKind("GLS", "Zustellung", "PaketShop zu weit entfernt")).toBe("parcelshop");
    expect(suggestKind("GLS", "Abholung", "Keine Abholung")).toBe("pickup");
    expect(suggestKind("GLS", "POD Unstimmigkeit", "Empfänger:in kennt Name/Adresse nicht, Zustellort in Nachbarschaft unbekannt")).toBe("not_received");
  });
});
