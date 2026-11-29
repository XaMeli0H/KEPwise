import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  beginViewer,
  cancelViewer,
  closeViewer,
  getViewerState,
  registerViewerHost,
  renameViewer,
  showError,
  showFile,
  subscribeViewer,
} from "./store";

const file = new File(["x"], "a.pdf", { type: "application/pdf" });
let unregister: Array<() => void> = [];

function host() {
  const off = registerViewerHost();
  unregister.push(off);
  return off;
}

beforeEach(() => {
  unregister = [];
});
afterEach(() => {
  for (const off of unregister) off();
  cancelViewer();
});

describe("beginViewer", () => {
  it("без хоста — null, состояние closed", () => {
    expect(beginViewer("a.pdf")).toBeNull();
    expect(getViewerState()).toEqual({ kind: "closed" });
  });

  it("с хостом — loading с именем", () => {
    host();
    const b = beginViewer("a.pdf");
    expect(b).not.toBeNull();
    expect(getViewerState()).toEqual({ kind: "loading", seq: b!.seq, name: "a.pdf" });
  });

  it("второй begin отменяет первый: побеждает последнее нажатие", () => {
    host();
    const first = beginViewer("a.pdf")!;
    const second = beginViewer("b.pdf")!;
    expect(second.seq).toBeGreaterThan(first.seq);
    expect(first.signal.aborted).toBe(true);
    expect(second.signal.aborted).toBe(false);
    const before = getViewerState();
    expect(showFile(first.seq, file, "pdf", null)).toBe(false);
    expect(showError(first.seq, "k")).toBe(false);
    expect(getViewerState()).toBe(before);
  });
});

describe("showFile / showError", () => {
  it("showFile текущего seq — open", () => {
    host();
    const b = beginViewer("a.pdf")!;
    expect(showFile(b.seq, file, "pdf", 3)).toBe(true);
    expect(getViewerState()).toEqual({ kind: "open", seq: b.seq, name: "a.pdf", file, viewer: "pdf", page: 3 });
  });

  it("showError — error с key и refresh (по умолчанию false)", () => {
    host();
    const b = beginViewer("a.pdf")!;
    expect(showError(b.seq, "someKey", true)).toBe(true);
    expect(getViewerState()).toEqual({ kind: "error", seq: b.seq, name: "a.pdf", key: "someKey", refresh: true });
    const c = beginViewer("c.pdf")!;
    showError(c.seq, "other");
    expect(getViewerState()).toMatchObject({ kind: "error", key: "other", refresh: false });
  });

  it("showFile без вида просмотра (тип не его или нужен свежий тап) — open с viewer null", () => {
    host();
    const b = beginViewer("Bericht.docx")!;
    const docx = new File(["x"], "Bericht.docx", { type: "application/octet-stream" });
    expect(showFile(b.seq, docx, null, null)).toBe(true);
    expect(getViewerState()).toEqual({ kind: "open", seq: b.seq, name: "Bericht.docx", file: docx, viewer: null, page: null });
  });

  it("после cancelViewer старый seq ничего не меняет", () => {
    host();
    const b = beginViewer("a.pdf")!;
    cancelViewer();
    expect(showFile(b.seq, file, "pdf", null)).toBe(false);
    expect(getViewerState()).toEqual({ kind: "closed" });
  });
});

describe("cancelViewer / closeViewer", () => {
  it("cancelViewer отменяет запрос и закрывает", () => {
    host();
    const b = beginViewer("a.pdf")!;
    cancelViewer();
    expect(b.signal.aborted).toBe(true);
    expect(getViewerState()).toEqual({ kind: "closed" });
  });

  it("closeViewer закрывает без отмены запроса", () => {
    host();
    const b = beginViewer("a.pdf")!;
    closeViewer();
    expect(b.signal.aborted).toBe(false);
    expect(getViewerState()).toEqual({ kind: "closed" });
  });

  it("closeViewer(чужой seq) ничего не делает", () => {
    host();
    const b = beginViewer("a.pdf")!;
    closeViewer(b.seq + 1);
    expect(getViewerState()).toMatchObject({ kind: "loading" });
    closeViewer(b.seq);
    expect(getViewerState()).toEqual({ kind: "closed" });
  });
});

describe("renameViewer — подпись «загрузки», когда имя стало известно позже нажатия", () => {
  it("текущая «загрузка» получает имя; без изменения имени подписчики не зовутся", () => {
    host();
    const b = beginViewer("Datei öffnen")!;
    const l = vi.fn();
    const off = subscribeViewer(l);
    renameViewer(b.seq, "Führungszeugnis.pdf");
    expect(getViewerState()).toEqual({ kind: "loading", seq: b.seq, name: "Führungszeugnis.pdf" });
    renameViewer(b.seq, "Führungszeugnis.pdf");
    expect(l).toHaveBeenCalledTimes(1);
    off();
  });

  it("чужой seq, закрытый просмотр, показанный файл или ошибка — без изменений", () => {
    host();
    const old = beginViewer("a.pdf")!;
    const b = beginViewer("b.pdf")!;
    renameViewer(old.seq, "x.pdf");
    expect(getViewerState()).toMatchObject({ kind: "loading", name: "b.pdf" });
    showFile(b.seq, file, "pdf", null);
    renameViewer(b.seq, "x.pdf");
    expect(getViewerState()).toMatchObject({ kind: "open", name: "b.pdf" });
    const c = beginViewer("c.pdf")!;
    showError(c.seq, "dlErrBuild");
    renameViewer(c.seq, "x.pdf");
    expect(getViewerState()).toMatchObject({ kind: "error", name: "c.pdf" });
    cancelViewer();
    renameViewer(c.seq, "x.pdf");
    expect(getViewerState()).toEqual({ kind: "closed" });
  });
});

describe("registerViewerHost", () => {
  it("размонтирование последнего хоста при loading — aborted и closed", () => {
    const off1 = host();
    const off2 = host();
    const b = beginViewer("a.pdf")!;
    off1();
    expect(b.signal.aborted).toBe(false);
    off2();
    expect(b.signal.aborted).toBe(true);
    expect(getViewerState()).toEqual({ kind: "closed" });
    expect(beginViewer("x.pdf")).toBeNull();
  });
});

describe("subscribeViewer", () => {
  it("подписчик зовётся на каждое изменение, после отписки — нет", () => {
    host();
    const l = vi.fn();
    const off = subscribeViewer(l);
    const b = beginViewer("a.pdf")!;
    expect(l).toHaveBeenCalledTimes(1);
    showFile(b.seq, file, "pdf", null);
    expect(l).toHaveBeenCalledTimes(2);
    closeViewer();
    expect(l).toHaveBeenCalledTimes(3);
    off();
    beginViewer("b.pdf");
    expect(l).toHaveBeenCalledTimes(3);
  });
});
