// Ссылки «в новой вкладке» внутри приложения KEPwise (оболочка Capacitor, 25.10):
// оболочка любой target="_blank" отдаёт в Safari, а у Safari свои куки — акт
// передачи там отвечал «not found». Внутри приложения такие ссылки открываются
// на месте (свой адрес) или уходят в меню «Поделиться» (файл из Storage).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

const openFile = vi.fn<(url: string, opts: object) => Promise<boolean>>(async () => true);
const sweepNativeDownloads = vi.fn(async () => {});
vi.mock("@/lib/download/client", () => ({
  openFile: (url: string, opts: object) => openFile(url, opts),
  sweepNativeDownloads: () => sweepNativeDownloads(),
}));

import { NativeLinks, interceptPlan } from "./native-links";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1";
const PC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15";
const stubUa = (userAgent: string, maxTouchPoints = 0) => vi.stubGlobal("navigator", { userAgent, maxTouchPoints });

// Перехватчик окна гасит переход после слушателя документа (jsdom не умеет навигацию),
// но сперва запоминает, остановил ли клик сам NativeLinks.
function click(a: HTMLAnchorElement): { defaultPrevented: boolean } {
  const seen = { defaultPrevented: false };
  const guard = (e: Event) => {
    seen.defaultPrevented = e.defaultPrevented;
    e.preventDefault();
  };
  window.addEventListener("click", guard);
  a.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  window.removeEventListener("click", guard);
  return seen;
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
  sessionStorage.clear();
  cleanup();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  openFile.mockClear();
  sweepNativeDownloads.mockClear();
});

const ORIGIN = "http://localhost:3000";
beforeEach(() => vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co"));
const STORAGE = (name: string) => `https://abc.supabase.co/storage/v1/object/sign/docs/${name}?token=1`;
const plan = (o: { native?: boolean; phone?: boolean; href: string; fileName?: string | null }) =>
  interceptPlan({ native: !!o.native, phone: !!o.phone, url: new URL(o.href), origin: ORIGIN, fileName: o.fileName ?? null });

describe("interceptPlan", () => {
  it("приложение: свой файл — open без view", () => {
    expect(plan({ native: true, href: `${ORIGIN}/api/r?a=1&view=1` })).toEqual({ action: "open", href: `${ORIGIN}/api/r?a=1`, page: null });
  });
  it("приложение: файл хранилища любого типа — open", () => {
    expect(plan({ native: true, href: STORAGE("a.pptx") })).toEqual({ action: "open", href: STORAGE("a.pptx"), page: null });
  });
  it("приложение: своя страница — assign; чужой сайт — none", () => {
    expect(plan({ native: true, href: `${ORIGIN}/fleet/x` })).toEqual({ action: "assign", href: `${ORIGIN}/fleet/x` });
    expect(plan({ native: true, href: "https://maps.apple.com/?q=1" })).toEqual({ action: "none" });
  });
  it("телефон: pdf и jpg из хранилища — open", () => {
    expect(plan({ phone: true, href: STORAGE("a.pdf") }).action).toBe("open");
    expect(plan({ phone: true, href: STORAGE("a.jpg") }).action).toBe("open");
  });
  it("телефон: pptx, без расширения, своя страница, чужой сайт — none", () => {
    expect(plan({ phone: true, href: STORAGE("a.pptx") })).toEqual({ action: "none" });
    expect(plan({ phone: true, href: STORAGE("scan") })).toEqual({ action: "none" });
    expect(plan({ phone: true, href: `${ORIGIN}/fleet/x` })).toEqual({ action: "none" });
    expect(plan({ phone: true, href: "https://example.com/a.pdf" })).toEqual({ action: "none" });
  });
  it("телефон: свой /api/…?view=1 — open без view; без view — none", () => {
    expect(plan({ phone: true, href: `${ORIGIN}/api/r?view=1` })).toEqual({ action: "open", href: `${ORIGIN}/api/r`, page: null });
    expect(plan({ phone: true, href: `${ORIGIN}/api/r` })).toEqual({ action: "none" });
  });
  it("телефон: тип решает путь, а не имя; имя без расширения становится name", () => {
    expect(plan({ phone: true, href: STORAGE("abc-scan.pdf"), fileName: "Police 2026" })).toEqual({
      action: "open", href: STORAGE("abc-scan.pdf"), name: "Police 2026", page: null,
    });
    expect(plan({ phone: true, href: STORAGE("abc"), fileName: "x.pdf" })).toEqual({ action: "none" });
  });
  it("чужой адрес с путём Storage — none: на телефоне и в приложении", () => {
    const evil = "https://evil.example/storage/v1/object/sign/x.pdf";
    expect(plan({ phone: true, href: evil })).toEqual({ action: "none" });
    expect(plan({ native: true, href: evil })).toEqual({ action: "none" });
  });
  it("ПК — всегда none", () => {
    expect(plan({ href: STORAGE("a.pdf") })).toEqual({ action: "none" });
    expect(plan({ href: `${ORIGIN}/api/r?view=1` })).toEqual({ action: "none" });
    expect(plan({ href: `${ORIGIN}/fleet` })).toEqual({ action: "none" });
  });
  it("имя из data-file-name и страница из #page", () => {
    expect(plan({ phone: true, href: `${STORAGE("a.pdf")}#page=4`, fileName: "Führerschein – A – B.pdf" })).toMatchObject({
      action: "open", name: "Führerschein – A – B.pdf", page: 4,
    });
  });
});

describe("NativeLinks", () => {
  it("на телефоне в браузере PDF из хранилища открывается во встроенном просмотре", () => {
    stubUa(IPHONE, 5);
    const url = STORAGE("a.pdf");
    const a = mount(url);
    a.dataset.fileName = "Police 2026";
    const ev = click(a);
    expect(ev.defaultPrevented).toBe(true);
    expect(openFile).toHaveBeenCalledWith(url, { name: "Police 2026", page: null, typeHint: "pdf" });
    expect(sweepNativeDownloads).not.toHaveBeenCalled();
  });

  it("на телефоне .pptx из хранилища не трогаем", () => {
    stubUa(IPHONE, 5);
    const ev = click(mount(STORAGE("a.pptx")));
    expect(ev.defaultPrevented).toBe(false);
    expect(openFile).not.toHaveBeenCalled();
  });

  it("на ПК ссылка на PDF не тронута", () => {
    stubUa(PC);
    const ev = click(mount(STORAGE("a.pdf")));
    expect(ev.defaultPrevented).toBe(false);
    expect(openFile).not.toHaveBeenCalled();
  });

  it("в приложении при монтировании чистим скачанное ровно один раз", () => {
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
    render(<NativeLinks />);
    expect(sweepNativeDownloads).toHaveBeenCalledTimes(1);
  });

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
    expect(openFile).not.toHaveBeenCalled();
  });

  it("в приложении файл из Storage уходит в меню «Поделиться»", () => {
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, origin: "http://localhost:3000", href: "http://localhost:3000/fleet" });
    const url = "https://abc.supabase.co/storage/v1/object/sign/docs/x.pdf?token=1";
    const ev = click(mount(url));
    expect(ev.defaultPrevented).toBe(true);
    expect(openFile).toHaveBeenCalledWith(url, { page: null, typeHint: "pdf" });
    expect(assign).not.toHaveBeenCalled();
  });

  it("в приложении свой PDF (отчёт по «Открыть») — в меню «Поделиться», а не на весь экран без выхода", () => {
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, origin: "http://localhost:3000", href: "http://localhost:3000/reports" });
    const ev = click(mount("http://localhost:3000/api/reports/repairs?from=2026-01-01&format=pdf&view=1"));
    expect(ev.defaultPrevented).toBe(true);
    // `view=1` (показ во вкладке) снят: нужен обычный файл с именем.
    expect(openFile).toHaveBeenCalledWith("http://localhost:3000/api/reports/repairs?from=2026-01-01&format=pdf", { page: null });
    expect(assign).not.toHaveBeenCalled();
  });

  it("в приложении чужой сайт по-прежнему открывается снаружи", () => {
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, origin: "http://localhost:3000", href: "http://localhost:3000/fleet" });
    const ev = click(mount("https://maps.apple.com/?q=1,2"));
    expect(ev.defaultPrevented).toBe(false);
    expect(assign).not.toHaveBeenCalled();
    expect(openFile).not.toHaveBeenCalled();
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
    a.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(assign).not.toHaveBeenCalled();
  });

  it("имя без data-file-name берётся из атрибута download (Unfallbericht)", () => {
    stubUa(IPHONE, 5);
    const url = STORAGE("a.pdf");
    const a = mount(url);
    a.setAttribute("download", "Unfallbericht_2026-11-01.pdf");
    click(a);
    expect(openFile).toHaveBeenCalledWith(url, { name: "Unfallbericht_2026-11-01.pdf", page: null, typeHint: "pdf" });
  });

  it("data-file-name важнее download", () => {
    stubUa(IPHONE, 5);
    const url = STORAGE("a.pdf");
    const a = mount(url);
    a.dataset.fileName = "Police";
    a.setAttribute("download", "x.pdf");
    click(a);
    expect(openFile).toHaveBeenCalledWith(url, { name: "Police", page: null, typeHint: "pdf" });
  });

  it("подсказка типа — расширение пути ссылки, а не имени", () => {
    stubUa(IPHONE, 5);
    const url = STORAGE("1732-ab12cd34-scan.JPG");
    const a = mount(url);
    a.dataset.fileName = "Bußgeldbescheid";
    click(a);
    expect(openFile).toHaveBeenCalledWith(url, { name: "Bußgeldbescheid", page: null, typeHint: "jpg" });
  });

  it("чистка скачанного в приложении — раз за сеанс, перезагрузка её не повторяет", () => {
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
    render(<NativeLinks />);
    expect(sweepNativeDownloads).toHaveBeenCalledTimes(1);
    cleanup();
    render(<NativeLinks />);
    expect(sweepNativeDownloads).toHaveBeenCalledTimes(1);
  });
});
