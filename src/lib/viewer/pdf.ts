// pdf.js грузится только при первом открытии PDF: статического импорта
// pdfjs-dist здесь нет, иначе он уехал бы в общий бандл оболочки.

const MAX_SIDE = 4096;
// Предел площади холста на iOS Safari (16 Мп): больше — холст молча пустой.
const MAX_AREA = 16_777_216;

export type PdfDoc = {
  pageCount: number;
  pageSize(n: number): Promise<{ width: number; height: number }>;
  renderPage(n: number, pixelWidth: number): Promise<Blob>;
  destroy(): Promise<void>;
};

/** Ширина картинки страницы в пикселях: с запасом ×2 для зума, в пределах холста iOS. */
export function renderWidth(
  cssWidth: number,
  dpr: number,
  pageW: number,
  pageH: number,
): number {
  return clampWidth(Math.round(cssWidth * dpr * 2), pageW, pageH);
}

// Общий предел: и renderWidth, и renderPage не выпускают холст за границы iOS.
function clampWidth(wanted: number, pageW: number, pageH: number): number {
  let w = wanted;
  if (!(w > 0)) return 1;
  w = Math.min(w, MAX_SIDE);
  if (pageW > 0 && pageH > 0) {
    const h = (w * pageH) / pageW;
    if (w * h > MAX_AREA) w = Math.floor(Math.sqrt((MAX_AREA * pageW) / pageH));
  }
  return Math.max(1, w);
}

// Предел ожидания первого документа: мёртвый воркер ничего не отвечает.
const LOAD_TIMEOUT_MS = 30_000;

type Shared = {
  worker: Worker;
  pdfWorker: { destroy(): void };
  failed: Promise<never>;
  ready: boolean;
  drop(e: Error): void;
};
let shared: Shared | null = null;

// Отдельная функция, чтобы тесты подменяли Worker.
function createWorker(): Worker {
  return new Worker(
    new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url),
    { type: "module" },
  );
}

type Pdfjs = typeof import("pdfjs-dist/legacy/build/pdf.mjs");

// Один воркер и один PDFWorker на вкладку: задачи загрузки им не владеют и
// не уничтожают его. Ошибка воркера сбрасывает общий экземпляр, следующий
// openPdf создаёт новый (иначе pdf.js ждал бы ответа вечно).
function getShared(pdfjs: Pdfjs): Shared {
  if (shared) return shared;
  const worker = createWorker();
  const pdfWorker = new pdfjs.PDFWorker({ port: worker as never });
  let fail!: (e: unknown) => void;
  const failed = new Promise<never>((_, reject) => (fail = reject));
  failed.catch(() => {});
  const me: Shared = {
    worker,
    pdfWorker,
    failed,
    ready: false,
    drop(e) {
      if (shared === me) shared = null;
      try {
        pdfWorker.destroy();
      } catch {}
      worker.terminate();
      fail(e);
    },
  };
  worker.addEventListener("error", () => me.drop(new Error("pdf-worker-failed")), {
    once: true,
  });
  shared = me;
  return me;
}

export async function openPdf(bytes: ArrayBuffer): Promise<PdfDoc> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const mine = getShared(pdfjs);

  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    worker: mine.pdfWorker as never,
    isEvalSupported: false,
    enableXfa: false,
    disableAutoFetch: true,
    disableStream: true,
    useSystemFonts: true,
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Лимит только пока воркер не ответил ни на один документ; потом открытие
  // большого файла на живом воркере не режем (закрытие — destroy задачи).
  const timeout = new Promise<never>((_, reject) => {
    if (mine.ready) return;
    timer = setTimeout(() => {
      // Воркер мог стать готовым, пока ждали: тогда это открытие ждёт без лимита.
      if (mine.ready) return;
      const e = new Error("pdf-load-timeout");
      mine.drop(e);
      reject(e);
    }, LOAD_TIMEOUT_MS);
  });
  timeout.catch(() => {});
  let doc;
  try {
    doc = await Promise.race([task.promise, mine.failed, timeout]);
  } catch (e) {
    // Не оставляем документ с целым файлом жить в воркере.
    void task.destroy().catch(() => {});
    throw e;
  } finally {
    clearTimeout(timer);
  }
  mine.ready = true;

  return {
    pageCount: doc.numPages,
    async pageSize(n) {
      const page = await doc.getPage(n);
      const { width, height } = page.getViewport({ scale: 1 });
      page.cleanup();
      return { width, height };
    },
    async renderPage(n, pixelWidth) {
      const page = await doc.getPage(n);
      const canvas = document.createElement("canvas");
      try {
        const base = page.getViewport({ scale: 1 });
        const w = clampWidth(pixelWidth, base.width, base.height);
        const viewport = page.getViewport({ scale: w / base.width });
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        const canvasContext = canvas.getContext("2d");
        if (!canvasContext) throw new Error("canvas-2d-unavailable");
        await page.render({
          canvasContext,
          viewport,
          annotationMode: pdfjs.AnnotationMode.ENABLE,
        }).promise;
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, "image/jpeg", 0.9),
        );
        if (!blob) throw new Error("canvas-to-blob-failed");
        return blob;
      } finally {
        // Освобождаем память холста сразу: на iOS их общий бюджет мал.
        canvas.width = canvas.height = 0;
        page.cleanup();
      }
    },
    async destroy() {
      await task.destroy();
    },
  };
}
