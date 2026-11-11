// Ссылки «в новой вкладке» внутри приложения KEPwise (оболочка Capacitor, 25.10):
// оболочка любой target="_blank" отдаёт в Safari, а у Safari свои куки — акт
// передачи там отвечал «not found». Внутри приложения такие ссылки открываются
// на месте (свой адрес) или уходят в меню «Поделиться» (файл из Storage).
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

const downloadFile = vi.fn<(url: string, opts: object) => Promise<boolean>>(async () => true);
vi.mock("@/lib/download/client", () => ({ downloadFile: (url: string, opts: object) => downloadFile(url, opts) }));

import { NativeLinks } from "./native-links";

function click(a: HTMLAnchorElement): MouseEvent {
  const ev = new MouseEvent("click", { bubbles: true, cancelable: true });
  a.dispatchEvent(ev);
  return ev;
}

function mount(href: string, target = "_blank"): HTMLAnchorElement {
  render(<NativeLinks />);
  const a = document.createElement("a");
  a.href = href;
  if (target) a.target = target;
  a.textContent = "x";
  document.body.appendChild(a);
  return a;
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  downloadFile.mockClear();
});

describe("NativeLinks", () => {
  it("вне приложения ничего не трогает", () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, origin: "http://localhost:3000", href: "http://localhost:3000/fleet" });
    const ev = click(mount("http://localhost:3000/fleet/v1/handover-report/r1"));
    expect(ev.defaultPrevented).toBe(false);
    expect(assign).not.toHaveBeenCalled();
  });

  it("в приложении свой адрес открывается на месте, а не в Safari", () => {
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, origin: "http://localhost:3000", href: "http://localhost:3000/fleet" });
    const ev = click(mount("http://localhost:3000/fleet/v1/handover-report/r1"));
    expect(ev.defaultPrevented).toBe(true);
    expect(assign).toHaveBeenCalledWith("http://localhost:3000/fleet/v1/handover-report/r1");
    expect(downloadFile).not.toHaveBeenCalled();
  });

  it("в приложении файл из Storage уходит в меню «Поделиться»", () => {
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, origin: "http://localhost:3000", href: "http://localhost:3000/fleet" });
    const url = "https://abc.supabase.co/storage/v1/object/sign/docs/x.pdf?token=1";
    const ev = click(mount(url));
    expect(ev.defaultPrevented).toBe(true);
    expect(downloadFile).toHaveBeenCalledWith(url, {});
    expect(assign).not.toHaveBeenCalled();
  });

  it("в приложении свой PDF (отчёт по «Открыть») — в меню «Поделиться», а не на весь экран без выхода", () => {
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, origin: "http://localhost:3000", href: "http://localhost:3000/reports" });
    const ev = click(mount("http://localhost:3000/api/reports/repairs?from=2026-01-01&format=pdf&view=1"));
    expect(ev.defaultPrevented).toBe(true);
    // `view=1` (показ во вкладке) снят: нужен обычный файл с именем.
    expect(downloadFile).toHaveBeenCalledWith("http://localhost:3000/api/reports/repairs?from=2026-01-01&format=pdf", {});
    expect(assign).not.toHaveBeenCalled();
  });

  it("в приложении чужой сайт по-прежнему открывается снаружи", () => {
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, origin: "http://localhost:3000", href: "http://localhost:3000/fleet" });
    const ev = click(mount("https://maps.apple.com/?q=1,2"));
    expect(ev.defaultPrevented).toBe(false);
    expect(assign).not.toHaveBeenCalled();
    expect(downloadFile).not.toHaveBeenCalled();
  });

  it("обычная ссылка без target не перехватывается", () => {
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, origin: "http://localhost:3000", href: "http://localhost:3000/fleet" });
    const ev = click(mount("http://localhost:3000/fleet", ""));
    expect(ev.defaultPrevented).toBe(false);
    expect(assign).not.toHaveBeenCalled();
  });

  it("ссылку, которую уже обработали (preventDefault), не трогает", () => {
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, origin: "http://localhost:3000", href: "http://localhost:3000/fleet" });
    const a = mount("http://localhost:3000/fleet/v1/handover-report/r1");
    a.addEventListener("click", (e) => e.preventDefault());
    click(a);
    expect(assign).not.toHaveBeenCalled();
  });
});
