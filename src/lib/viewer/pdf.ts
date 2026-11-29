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
  let w = Math.round(cssWidth * dpr * 2);
  if (!(w > 0)) return 1;
  w = Math.min(w, MAX_SIDE);
  if (pageW > 0 && pageH > 0) {
    const h = (w * pageH) / pageW;
    if (w * h > MAX_AREA) w = Math.floor(Math.sqrt((MAX_AREA * pageW) / pageH));
  }
  return Math.max(1, w);
}

let workerCreated = false;

// Отдельная функция, чтобы тесты подменяли Worker.
function createWorker(): Worker {
  return new Worker(
    new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url),
    { type: "module" },
  );
}

export async function openPdf(bytes: ArrayBuffer): Promise<PdfDoc> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // Один воркер на вкладку: каждый документ не плодит свой поток.
  if (!workerCreated) {
    pdfjs.GlobalWorkerOptions.workerPort = createWorker();
    workerCreated = true;
  }

  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    isEvalSupported: false,
    enableXfa: false,
    disableAutoFetch: true,
    disableStream: true,
    useSystemFonts: true,
  });
  const doc = await task.promise;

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
        const viewport = page.getViewport({ scale: pixelWidth / base.width });
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        const canvasContext = canvas.getContext("2d");
        if (!canvasContext) throw new Error("canvas-2d-unavailable");
        await page.render({
          canvasContext,
          viewport,
          annotationMode: pdfjs.AnnotationMode.DISABLE,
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
