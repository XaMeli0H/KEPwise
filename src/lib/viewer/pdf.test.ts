import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const destroyTask = vi.fn(async () => {});
const getDocument = vi.fn();
const GlobalWorkerOptions: { workerPort?: unknown } = {};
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
  AnnotationMode: { DISABLE: 0 },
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
  const WorkerStub = vi.fn();
  const canvases: HTMLCanvasElement[] = [];
  const origGetContext = HTMLCanvasElement.prototype.getContext;
  const origToBlob = HTMLCanvasElement.prototype.toBlob;

  beforeEach(() => {
    vi.resetModules();
    WorkerStub.mockClear();
    getDocument.mockReset();
    destroyTask.mockClear();
    delete GlobalWorkerOptions.workerPort;
    getDocument.mockReturnValue({
      promise: Promise.resolve({ numPages: 7, getPage }),
      destroy: destroyTask,
    });
    vi.stubGlobal("Worker", WorkerStub);
    canvases.length = 0;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
      canvases.push(this);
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
    expect(GlobalWorkerOptions.workerPort).toBeDefined();
  });

  it("pageSize отдаёт размер страницы при масштабе 1", async () => {
    const doc = await openPdf(new ArrayBuffer(1));
    expect(await doc.pageSize(1)).toEqual({ width: 600, height: 800 });
  });
});
