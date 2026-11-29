// MaRestrictedOpen: ПК — окно/переход как было; телефон и приложение — openSigned.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  wants: false,
  native: false,
  openAction: vi.fn(),
  openSigned: vi.fn(),
}));
vi.mock("@/lib/actions/marktzugang", () => ({ openMaRestrictedFile: m.openAction }));
vi.mock("@/lib/viewer/where", () => ({ wantsInPageViewer: () => m.wants }));
vi.mock("@/lib/native/bridge", () => ({ isNativeApp: () => m.native }));
vi.mock("@/lib/download/client", () => ({ openSigned: m.openSigned, gestureStart: () => 123 }));

import { MaRestrictedOpen } from "./restricted-open";

beforeEach(() => {
  m.openAction.mockReset().mockResolvedValue("https://s/signed");
  m.openSigned.mockReset().mockResolvedValue(true);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const click = () => fireEvent.click(screen.getByRole("button"));

describe("MaRestrictedOpen", () => {
  it("ПК — window.open, без просмотра", async () => {
    m.wants = false;
    const open = vi.spyOn(window, "open").mockReturnValue({} as Window);
    render(<MaRestrictedOpen id="d1" />);
    click();
    await waitFor(() => expect(open).toHaveBeenCalledWith("https://s/signed", "_blank", "noopener"));
    expect(m.openSigned).not.toHaveBeenCalled();
  });

  it.each([
    ["телефон", false],
    ["приложение", true],
  ])("%s — openSigned с моментом жеста", async (_n, native) => {
    m.wants = true;
    m.native = native;
    const open = vi.spyOn(window, "open").mockReturnValue({} as Window);
    render(<MaRestrictedOpen id="d1" />);
    click();
    await waitFor(() => expect(m.openSigned).toHaveBeenCalledWith("https://s/signed", undefined, 123));
    expect(open).not.toHaveBeenCalled();
  });
});
