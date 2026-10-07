// Превью ленты рисует тот же QR, что и PDF: версию берёт из раскладки (tapeLayout → qr.version).
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/site", () => ({ siteUrl: "https://kepwise.de" }));

const { NarrowTapeNote, TapePreview } = await import("./tape-preview");
const { I18nProvider } = await import("@/lib/i18n/context");
const { messagesFor } = await import("@/lib/i18n/messages");
const { itemShortUrl, qrPath } = await import("@/lib/inventory/qr");
const { tapeLayout } = await import("@/lib/inventory/tape-layout");

afterEach(cleanup);

const profile = (tape_mm: number) => ({
  id: "p1", name: "P750W", model: "PT-P750W", tape_mm, show_name: false, updated_at: "2026-10-07T10:00:00Z",
});
const label = { number: "INV-00001", name: "Bohrmaschine", qrCode: "7KM2QX9A" };

describe("TapePreview", () => {
  for (const tape of [9, 12, 18, 24] as const) {
    it(`${tape} мм: QR той же версии, что в PDF`, () => {
      const { container } = render(<TapePreview profile={profile(tape)} label={label} />);
      const g = tapeLayout("PT-P750W", tape, [{ number: label.number, name: label.name }], false)!;
      const expected = qrPath(itemShortUrl(label.qrCode), { version: g.qr.version });
      expect(expected.size).toBe(g.qr.modules);
      const path = container.querySelector("path[shape-rendering='crispEdges']")!;
      expect(path.getAttribute("d")).toBe(expected.d);
      const scale = Number(/scale\(([\d.e+-]+)\)/.exec(path.parentElement!.getAttribute("transform")!)![1]);
      expect(scale * g.qr.modules).toBeCloseTo(g.qr.sizePt, 6);
    });
  }
});

describe("NarrowTapeNote", () => {
  const ru = messagesFor("ru");
  const note = (model: string, tape: number) =>
    render(
      <I18nProvider locale="ru" messages={ru}>
        <NarrowTapeNote model={model} tape={tape} />
      </I18nProvider>,
    ).container.textContent ?? "";

  it("«Почему?» называет долю восстановления по уровню коррекции этой ленты", () => {
    expect(note("PT-P750W", 12)).toContain("до 30 % повреждений");
    cleanup();
    expect(note("PT-P750W", 9)).toContain("до 25 % повреждений");
    cleanup();
    expect(note("PT-P950NW", 9)).toContain("до 25 % повреждений");
  });

  it("на широкой ленте подсказки нет", () => {
    expect(note("PT-P750W", 24)).toBe("");
  });
});
