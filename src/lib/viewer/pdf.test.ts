import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const destroyTask = vi.fn(async () => {});
const getDocument = vi.fn();
const GlobalWorkerOptions: { workerPort?: unknown } = {};
const pdfWorkerDestroy = vi.fn();
const PDFWorkerStub = vi.fn(function (this: { destroy: () => void }) {
  this.destroy = pdfWorkerDestroy;
});
const render = vi.fn(() => ({ promise: Promise.resolve() }));
const cleanup = vi.fn();
const getPage = vi.fn(async () => ({
  getViewport: ({ scale }: { scale: number }) => ({
    width: 600 * scale,
    height: 800 * scale,
  }),
  render,
  cleanup,
}));

vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => ({
  getDocument: (opts: unknown) => getDocument(opts),
  GlobalWorkerOptions,
  PDFWorker: PDFWorkerStub,
  AnnotationMode: { DISABLE: 0, ENABLE: 1 },
}));

import { openPdf, renderWidth } from "./pdf";

describe("renderWidth", () => {
  it("цель — ширина × dpr × 2", () => {
    expect(renderWidth(390, 3, 595, 842)).toBe(2340);
  });
  it("не больше 4096 и по площади в пределе", () => {
    const w = renderWidth(1366, 2, 595, 842);
    expect(w).toBeLessThanOrEqual(4096);
    expect(w * ((w * 842) / 595)).toBeLessThanOrEqual(16_777_216);
  });
  it("очень высокая страница укладывается в площадь", () => {
    const w = renderWidth(390, 3, 595, 20000);
    expect(w * Math.floor((w * 20000) / 595)).toBeLessThanOrEqual(16_777_216);
    expect(w).toBeGreaterThanOrEqual(1);
  });
  it("мусорные входы дают хотя бы 1", () => {
    expect(renderWidth(0, 0, 0, 0)).toBeGreaterThanOrEqual(1);
  });
});

describe("openPdf", () => {
  const listeners: Array<(e: unknown) => void> = [];
  const terminate = vi.fn();
  const WorkerStub = vi.fn(function (this: Record<string, unknown>) {
    this.addEventListener = (_: string, cb: (e: unknown) => void) => listeners.push(cb);
    this.terminate = terminate;
  });
  const sizes: Array<[number, number]> = [];
  const canvases: HTMLCanvasElement[] = [];
  const origGetContext = HTMLCanvasElement.prototype.getContext;
  const origToBlob = HTMLCanvasElement.prototype.toBlob;

  beforeEach(() => {
    vi.resetModules();
    WorkerStub.mockClear();
    PDFWorkerStub.mockClear();
    pdfWorkerDestroy.mockClear();
    terminate.mockClear();
    render.mockClear();
    listeners.length = 0;
    sizes.length = 0;
    getDocument.mockReset();
    destroyTask.mockClear();
    getDocument.mockReturnValue({
      promise: Promise.resolve({ numPages: 7, getPage }),
      destroy: destroyTask,
    });
    vi.stubGlobal("Worker", WorkerStub);
    canvases.length = 0;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
      canvases.push(this);
      sizes.push([this.width, this.height]);
      return {} as never;
    } as never;
    HTMLCanvasElement.prototype.toBlob = function (cb, type) {
      cb(new Blob(["x"], { type }));
    };
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    HTMLCanvasElement.prototype.getContext = origGetContext;
    HTMLCanvasElement.prototype.toBlob = origToBlob;
  });

  it("передаёт байты и isEvalSupported: false, pageCount из numPages", async () => {
    const { openPdf: open } = await import("./pdf");
    const bytes = new Uint8Array([1, 2, 3]).buffer;
    const doc = await open(bytes);
    const opts = getDocument.mock.calls[0][0];
    expect(opts.isEvalSupported).toBe(false);
    expect(Array.from(opts.data)).toEqual([1, 2, 3]);
    expect(doc.pageCount).toBe(7);
  });

  it("destroy зовёт destroy загрузочной задачи", async () => {
    const doc = await openPdf(new ArrayBuffer(1));
    await doc.destroy();
    expect(destroyTask).toHaveBeenCalledTimes(1);
  });

  it("renderPage даёт jpeg и обнуляет холст", async () => {
    const doc = await openPdf(new ArrayBuffer(1));
    const blob = await doc.renderPage(1, 300);
    expect(blob.type).toBe("image/jpeg");
    expect(canvases[0].width).toBe(0);
    expect(canvases[0].height).toBe(0);
    expect(cleanup).toHaveBeenCalled();
  });

  it("renderPage отказывает, если нет 2d-контекста", async () => {
    HTMLCanvasElement.prototype.getContext = (() => null) as never;
    const doc = await openPdf(new ArrayBuffer(1));
    await expect(doc.renderPage(1, 300)).rejects.toThrow();
  });

  it("воркер создаётся один раз на два openPdf", async () => {
    const { openPdf: open } = await import("./pdf");
    await open(new ArrayBuffer(1));
    await open(new ArrayBuffer(1));
    expect(WorkerStub).toHaveBeenCalledTimes(1);
    expect(PDFWorkerStub).toHaveBeenCalledTimes(1);
  });

  it("pageSize отдаёт размер страницы при масштабе 1", async () => {
    const doc = await openPdf(new ArrayBuffer(1));
    expect(await doc.pageSize(1)).toEqual({ width: 600, height: 800 });
  });

  it("getDocument получает общий PDFWorker", async () => {
    await openPdf(new ArrayBuffer(1));
    expect(getDocument.mock.calls[0][0].worker).toBeDefined();
  });

  it("ошибка воркера: openPdf отказывает, воркер сброшен, следующий open создаёт новый", async () => {
    const { openPdf: open } = await import("./pdf");
    getDocument.mockReturnValueOnce({
      promise: new Promise(() => {}),
      destroy: destroyTask,
    });
    const p = open(new ArrayBuffer(1));
    await vi.waitFor(() => expect(listeners.length).toBe(1));
    listeners[0](new Event("error"));
    await expect(p).rejects.toMatchObject({ message: "pdf-worker-failed" });
    expect(terminate).toHaveBeenCalledTimes(1);
    expect(pdfWorkerDestroy).toHaveBeenCalledTimes(1);
    expect(destroyTask).toHaveBeenCalledTimes(1);
    await open(new ArrayBuffer(1));
    expect(WorkerStub).toHaveBeenCalledTimes(2);
  });

  it("отказ загрузки уничтожает задачу и пробрасывает ошибку", async () => {
    getDocument.mockReturnValueOnce({
      promise: Promise.reject(new Error("bad pdf")),
      destroy: destroyTask,
    });
    await expect(openPdf(new ArrayBuffer(1))).rejects.toThrow("bad pdf");
    expect(destroyTask).toHaveBeenCalledTimes(1);
  });

  it("render получает AnnotationMode.ENABLE", async () => {
    const doc = await openPdf(new ArrayBuffer(1));
    await doc.renderPage(1, 300);
    const calls = render.mock.calls as unknown as Array<[{ annotationMode: number }]>;
    expect(calls[0][0].annotationMode).toBe(1);
  });

  it("renderPage сам ограничивает огромную ширину", async () => {
    const doc = await openPdf(new ArrayBuffer(1));
    await doc.renderPage(1, 100000);
    const calls = render.mock.calls as unknown as Array<[{ viewport: { width: number; height: number } }]>;
    const { width, height } = calls[0][0].viewport;
    expect(width).toBeLessThanOrEqual(4096);
    expect(Math.floor(width) * Math.floor(height)).toBeLessThanOrEqual(16_777_216);
  });

  it("первая загрузка без ответа: через 30 с отказ, сброс, новый воркер", async () => {
    vi.useFakeTimers();
    try {
      const { openPdf: open } = await import("./pdf");
      getDocument.mockReturnValueOnce({
        promise: new Promise(() => {}),
        destroy: destroyTask,
      });
      const p = open(new ArrayBuffer(1));
      const assertion = expect(p).rejects.toMatchObject({ message: "pdf-load-timeout" });
      let settled = false;
      p.catch(() => {}).finally(() => (settled = true));
      await vi.advanceTimersByTimeAsync(29_999);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await assertion;
      expect(terminate).toHaveBeenCalledTimes(1);
      expect(pdfWorkerDestroy).toHaveBeenCalledTimes(1);
      expect(destroyTask).toHaveBeenCalledTimes(1);
      await open(new ArrayBuffer(1));
      expect(WorkerStub).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("после первого успеха лимита времени нет", async () => {
    vi.useFakeTimers();
    try {
      const { openPdf: open } = await import("./pdf");
      await open(new ArrayBuffer(1));
      expect(vi.getTimerCount()).toBe(0);
      let resolveDoc!: (d: unknown) => void;
      getDocument.mockReturnValueOnce({
        promise: new Promise((r) => (resolveDoc = r)),
        destroy: destroyTask,
      });
      const p = open(new ArrayBuffer(1));
      await vi.advanceTimersByTimeAsync(60_000);
      resolveDoc({ numPages: 3, getPage });
      expect((await p).pageCount).toBe(3);
      expect(terminate).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("таймер второго первого открытия не сбрасывает уже готовый воркер", async () => {
    vi.useFakeTimers();
    try {
      const { openPdf: open } = await import("./pdf");
      let resolveA!: (d: unknown) => void;
      let resolveB!: (d: unknown) => void;
      getDocument
        .mockReturnValueOnce({ promise: new Promise((r) => (resolveA = r)), destroy: destroyTask })
        .mockReturnValueOnce({ promise: new Promise((r) => (resolveB = r)), destroy: destroyTask });
      const a = open(new ArrayBuffer(1));
      await vi.advanceTimersByTimeAsync(1);
      const b = open(new ArrayBuffer(1));
      let bSettled = false;
      b.catch(() => {}).finally(() => (bSettled = true));
      await vi.advanceTimersByTimeAsync(1);
      resolveA({ numPages: 2, getPage });
      await a;
      await vi.advanceTimersByTimeAsync(30_000);
      expect(bSettled).toBe(false);
      expect(terminate).not.toHaveBeenCalled();
      resolveB({ numPages: 5, getPage });
      expect((await b).pageCount).toBe(5);
      await open(new ArrayBuffer(1));
      expect(WorkerStub).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
