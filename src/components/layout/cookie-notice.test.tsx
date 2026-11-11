import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { CookieNotice } from "./cookie-notice";

const props = { text: "Nur notwendige Cookies.", linkLabel: "Datenschutz", detailsLabel: "Welche Cookies?", okLabel: "Verstanden" };
type Win = Window & { Capacitor?: { isNativePlatform: () => boolean } };

/** Плашка показывается кадром позже (rAF) — ждём его. */
const nextFrame = () => act(() => new Promise<void>((done) => requestAnimationFrame(() => done())));

afterEach(() => {
  cleanup();
  localStorage.clear();
  delete (window as Win).Capacitor;
});

describe("CookieNotice", () => {
  it("на сайте — показывается, пока не нажали «Понятно»", async () => {
    render(<CookieNotice {...props} />);
    await nextFrame();
    expect(screen.getByText("Verstanden")).toBeInTheDocument();
  });
  it("в приложении KEPwise из App Store — не показывается: это примета сайта", async () => {
    (window as Win).Capacitor = { isNativePlatform: () => true };
    render(<CookieNotice {...props} />);
    await nextFrame();
    expect(screen.queryByText("Verstanden")).toBeNull();
  });
  it("уже нажали «Понятно» — не показывается", async () => {
    localStorage.setItem("kepwise-cookie-ack", "1");
    render(<CookieNotice {...props} />);
    await nextFrame();
    expect(screen.queryByText("Verstanden")).toBeNull();
  });
});
