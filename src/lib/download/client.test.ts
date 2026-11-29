import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  canSaveFile,
  canShareFile,
  deliverFile,
  dismissDownload,
  downloadFile,
  fileNameFromDisposition,
  getDownloadState,
  openFile,
  openSigned,
  saveFile,
  shareFile,
  subscribeDownload,
  sweepNativeDownloads,
  withExtension,
} from "./client";
import { beginViewer, cancelViewer, getViewerState, registerViewerHost } from "@/lib/viewer/store";

// Настоящий beginViewer под наблюдением: на ПК его не должны звать вовсе.
vi.mock("@/lib/viewer/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/viewer/store")>();
  return { ...actual, beginViewer: vi.fn(actual.beginViewer) };
});

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36";
const SIGNED = "https://x.supabase.co/storage/v1/object/sign/documents/org/employee-docs/e/1732712345678-ab12cd34-scan.pdf?token=1";
const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

// Ответ маршрута принимается только со ссылкой на наш Supabase (SIGNED — оттуда)
beforeEach(() => vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://x.supabase.co"));

const hosts: Array<() => void> = [];
const restores: Array<() => void> = [];

afterEach(() => {
  vi.useRealTimers();
  for (const off of hosts.splice(0)) off();
  for (const undo of restores.splice(0)) undo();
  cancelViewer();
  vi.mocked(beginViewer).mockClear();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  dismissDownload();
  dismissDownload();
});

/** Хост просмотра на странице — как в оболочке `(app)`. */
const host = () => hosts.push(registerViewerHost());
const phone = () => vi.stubGlobal("navigator", { userAgent: IPHONE, maxTouchPoints: 5 });
const pc = () => vi.stubGlobal("navigator", { userAgent: WINDOWS, maxTouchPoints: 0 });

type Native = (plugin: string, method: string, options?: { path?: string }) => Promise<unknown>;

/** Оболочка приложения KEPwise; `preview` — есть ли в ней плагин FilePreview (1.0.2+). */
function app(nativePromise: Native, preview: boolean) {
  vi.stubGlobal("Capacitor", {
    isNativePlatform: () => true,
    isPluginAvailable: (name: string) => preview && name === "FilePreview",
    nativePromise,
  });
}

/** Ответы оболочки: файл пишется в кэш, системный просмотр показывает или отказывает. */
function shell(preview: "shown" | "refused" = "shown") {
  return vi.fn<Native>(async (plugin, method, options) => {
    if (plugin === "Filesystem" && method === "writeFile") return { uri: `file:///cache/${options?.path}` };
    if (plugin === "FilePreview" && preview === "refused") throw Object.assign(new Error("unsupported"), { code: "unsupported" });
    return {};
  });
}

const calls = (m: { mock: { calls: unknown[][] } }) => m.mock.calls.map(([plugin, method]) => `${plugin}.${method}`);

function reply(type: string, fileName?: string): Response {
  const headers: Record<string, string> = { "content-type": type };
  if (fileName) headers["content-disposition"] = `attachment; filename="${fileName}"`;
  return new Response(new Uint8Array([37, 80, 68, 70]), { headers });
}

/** Открытый просмотр (а не загрузка или ошибка). */
function shown() {
  const s = getViewerState();
  if (s.kind !== "open") throw new Error(`просмотр не открыт: ${s.kind}`);
  return s;
}

/** a[download] без настоящего перехода jsdom; имена сохранённых файлов — в `saved`. */
function anchors() {
  vi.stubGlobal("URL", Object.assign(class extends URL {}, { createObjectURL: vi.fn(() => "blob:kepwise"), revokeObjectURL: vi.fn() }));
  const saved: string[] = [];
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    saved.push(this.download);
  });
  restores.push(() => click.mockRestore());
  return saved;
}

describe("fileNameFromDisposition", () => {
  it("UTF-8 имя из filename* важнее ASCII-замены", () => {
    expect(
      fileNameFromDisposition(
        `attachment; filename="Sotrudniki - GLS - 02.10.2026.pdf"; filename*=UTF-8''%D0%A1%D0%BE%D1%82%D1%80%D1%83%D0%B4%D0%BD%D0%B8%D0%BA%D0%B8%20%E2%80%93%20GLS.pdf`,
      ),
    ).toBe("Сотрудники – GLS.pdf");
    expect(fileNameFromDisposition(`attachment; filename="a b.xlsx"`)).toBe("a b.xlsx");
    expect(fileNameFromDisposition(null)).toBeNull();
  });
});

describe("downloadFile — плашка во время сборки (/qa 02.10)", () => {
  it("крестик прячет «Готовлю файл…», повторное нажатие показывает её снова, второго запроса нет", async () => {
    let release!: (r: Response) => void;
    const fetchMock = vi.fn(() => new Promise<Response>((r) => (release = r)));
    vi.stubGlobal("fetch", fetchMock);

    const first = downloadFile("/api/lists/employees");
    expect(getDownloadState()).toMatchObject({ kind: "busy" });

    dismissDownload();
    expect(getDownloadState()).toMatchObject({ kind: "busy", hidden: true });

    expect(await downloadFile("/api/lists/vehicles")).toBe(false);
    expect(getDownloadState()).toMatchObject({ kind: "busy", hidden: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    release(new Response("x", { status: 403 }));
    await first;
    expect(getDownloadState()).toEqual({ kind: "error", key: "dlErrNoRight" });
  });

  it("причина отказа из x-error-code — наблюдателю «только в сессии поддержки»", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("Forbidden", { status: 403, headers: { "x-error-code": "rptSupportOnly" } })));
    await downloadFile("/api/fuel/transactions/export?format=pdf");
    expect(getDownloadState()).toEqual({ kind: "error", key: "rptSupportOnly" });
  });
});

describe("downloadFile — внутри приложения KEPwise (оболочка Capacitor)", () => {
  const pdf = () =>
    new Response(new Uint8Array([37, 80, 68, 70]), {
      headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="Sotrudniki.pdf"` },
    });

  it("файл уходит в кэш приложения и в нативное меню «Поделиться», а не в a[download]", async () => {
    const nativePromise = vi.fn(async (plugin: string) =>
      plugin === "Filesystem" ? { uri: "file:///cache/downloads/Sotrudniki.pdf" } : { activityType: "save" },
    );
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true, nativePromise });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click");

    // Байты — напрямую: Blob из fetch (undici) jsdom-овский File не читает, в браузере этого шва нет.
    await deliverFile(new File([new Uint8Array([37, 80, 68, 70])], "Sotrudniki.pdf", { type: "application/pdf" }));

    expect(nativePromise).toHaveBeenNthCalledWith(1, "Filesystem", "writeFile", {
      path: "downloads/Sotrudniki.pdf",
      data: btoa("%PDF"),
      directory: "CACHE",
      recursive: true,
    });
    expect(nativePromise).toHaveBeenNthCalledWith(2, "Share", "share", {
      files: ["file:///cache/downloads/Sotrudniki.pdf"],
      title: "Sotrudniki.pdf",
    });
    expect(click).not.toHaveBeenCalled();
    expect(getDownloadState()).toEqual({ kind: "idle" });
    click.mockRestore();
  });

  it("человек закрыл меню — не ошибка; сбой записи — понятная ошибка, а не вечное «Готовлю файл…»", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => pdf()));
    vi.stubGlobal("Capacitor", {
      isNativePlatform: () => true,
      nativePromise: vi.fn(async (plugin: string) => {
        if (plugin === "Share") throw new Error("Share canceled");
        return { uri: "file:///x.pdf" };
      }),
    });
    await downloadFile("/api/lists/employees");
    expect(getDownloadState()).toEqual({ kind: "idle" });

    vi.stubGlobal("Capacitor", {
      isNativePlatform: () => true,
      nativePromise: vi.fn(async () => {
        throw new Error("disk full");
      }),
    });
    await downloadFile("/api/lists/employees");
    expect(getDownloadState()).toEqual({ kind: "error", key: "dlErrBuild" });
  });
});

describe("withExtension — имя файла, которое телефон сумеет открыть", () => {
  it("имя без расширения получает его по типу содержимого", () => {
    expect(withExtension("versicherungsschein", "application/pdf")).toBe("versicherungsschein.pdf");
    expect(withExtension("3b26f069-79a3-4046-b0db-e08a", "image/jpeg; charset=binary")).toBe("3b26f069-79a3-4046-b0db-e08a.jpg");
  });
  it("имя со своим расширением не трогаем", () => {
    expect(withExtension("Tourenplanung – KW 46 2026.pdf", "application/pdf")).toBe("Tourenplanung – KW 46 2026.pdf");
    expect(withExtension("scan.JPG", "image/jpeg")).toBe("scan.JPG");
  });
  it("неизвестный тип — имя как есть", () => {
    expect(withExtension("datei", "application/octet-stream")).toBe("datei");
    expect(withExtension("datei", null)).toBe("datei");
  });
});

describe("withExtension — расширение по типу самого файла, а не по подписи (прогулка 29.11)", () => {
  it("«.2026» из даты в подписи — не расширение: дописываем", () => {
    expect(withExtension("Anhörungsbogen 12.03.2026", "application/pdf")).toBe("Anhörungsbogen 12.03.2026.pdf");
  });
  it("известное, но чужое для типа расширение заменяется", () => {
    expect(withExtension("IMG_0123.HEIC", "image/jpeg")).toBe("IMG_0123.jpg");
    expect(withExtension("scan.JPG", "image/png")).toBe("scan.png");
  });
  it("своё расширение остаётся; jpg и jpeg — одно и то же", () => {
    expect(withExtension("Scan.pdf", "application/pdf")).toBe("Scan.pdf");
    expect(withExtension("foto.jpeg", "image/jpeg")).toBe("foto.jpeg");
  });
});

describe("openFile / openSigned на ПК — ровно прежнее скачивание", () => {
  it("ПК: openSigned скачивает как downloadSigned", async () => {
    pc();
    host();
    const saved = anchors();
    const fetchMock = vi.fn(async () => reply("application/pdf"));
    vi.stubGlobal("fetch", fetchMock);
    const seen: string[] = [];
    const off = subscribeDownload(() => seen.push(getDownloadState().kind));

    expect(await openSigned(SIGNED, "Sotrudniki.pdf", Date.now(), { page: 3 })).toBe(true);
    off();

    expect(fetchMock).toHaveBeenCalledWith(SIGNED, { cache: "no-store" });
    expect(saved).toEqual(["Sotrudniki.pdf"]);
    expect(seen.filter((kind) => kind !== "idle")).toEqual([]);
    expect(getDownloadState()).toEqual({ kind: "idle" });
    expect(beginViewer).not.toHaveBeenCalled();
    expect(getViewerState()).toEqual({ kind: "closed" });
  });

  it("ПК: openFile — это downloadFile: «Готовлю файл…», затем скачивание; просмотра нет", async () => {
    pc();
    host();
    const saved = anchors();
    let release!: (r: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((r) => (release = r))));

    const done = openFile("/api/lists/employees", { name: "Liste", page: 2 });
    expect(getDownloadState()).toMatchObject({ kind: "busy", url: "/api/lists/employees" });
    release(reply("application/pdf", "Sotrudniki.pdf"));

    expect(await done).toBe(true);
    expect(saved).toEqual(["Sotrudniki.pdf"]);
    expect(beginViewer).not.toHaveBeenCalled();
    expect(getViewerState()).toEqual({ kind: "closed" });
  });
});

describe("openFile в приложении KEPwise", () => {
  it("приложение с FilePreview: файл в кэш и в системный просмотр", async () => {
    host();
    const nativePromise = shell();
    app(nativePromise, true);
    vi.stubGlobal("fetch", vi.fn(async () => reply("application/pdf", "Sotrudniki.pdf")));

    const done = openFile("/api/lists/employees?format=pdf");
    // Просмотр открылся сразу по нажатию — «загрузка» с именем, пока файл в пути.
    expect(getViewerState()).toMatchObject({ kind: "loading" });
    expect(await done).toBe(true);

    expect(nativePromise).toHaveBeenNthCalledWith(1, "Filesystem", "writeFile", {
      path: "downloads/Sotrudniki.pdf",
      data: expect.any(String),
      directory: "CACHE",
      recursive: true,
    });
    expect(nativePromise).toHaveBeenNthCalledWith(2, "FilePreview", "open", {
      uri: "file:///cache/downloads/Sotrudniki.pdf",
      title: "Sotrudniki.pdf",
    });
    expect(calls(nativePromise)).not.toContain("Share.share");
    expect(getViewerState()).toEqual({ kind: "closed" });
    expect(getDownloadState()).toEqual({ kind: "idle" });
  });

  it("FilePreview отказал, PDF → просмотрщик сайта", async () => {
    host();
    const nativePromise = shell("refused");
    app(nativePromise, true);
    vi.stubGlobal("fetch", vi.fn(async () => reply("application/pdf", "Sotrudniki.pdf")));

    expect(await openFile("/api/lists/employees?format=pdf")).toBe(true);

    expect(shown()).toMatchObject({ viewer: "pdf", page: null });
    expect(shown().file.name).toBe("Sotrudniki.pdf");
    expect(calls(nativePromise)).not.toContain("Share.share");
  });

  it("FilePreview отказал, .pptx → «Поделиться»", async () => {
    host();
    const nativePromise = shell("refused");
    app(nativePromise, true);
    vi.stubGlobal("fetch", vi.fn(async () => reply(PPTX)));

    await openFile("https://x.supabase.co/storage/v1/object/sign/documents/org/briefings/1732712345678-Brandschutz.pptx?token=1", {
      name: "Brandschutz.pptx",
    });

    expect(calls(nativePromise)).toContain("FilePreview.open");
    expect(nativePromise).toHaveBeenCalledWith("Share", "share", {
      files: ["file:///cache/downloads/Brandschutz.pptx"],
      title: "Brandschutz.pptx",
    });
    expect(getViewerState()).toEqual({ kind: "closed" });
  });

  it("ссылка на страницу 3 в приложении с FilePreview → просмотрщик сайта", async () => {
    host();
    const nativePromise = shell();
    app(nativePromise, true);
    vi.stubGlobal("fetch", vi.fn(async () => reply("application/pdf")));

    await openFile(SIGNED, { name: "Paket.pdf", page: 3 });

    expect(shown()).toMatchObject({ viewer: "pdf", page: 3 });
    expect(calls(nativePromise)).not.toContain("FilePreview.open");
  });

  it("приложение без FilePreview (1.0.1), PDF → просмотрщик сайта", async () => {
    host();
    const nativePromise = shell();
    app(nativePromise, false);
    vi.stubGlobal("fetch", vi.fn(async () => reply("application/pdf", "Sotrudniki.pdf")));

    await openFile("/api/lists/employees?format=pdf");

    expect(shown()).toMatchObject({ viewer: "pdf" });
    expect(nativePromise).not.toHaveBeenCalled();
  });

  it("приложение без FilePreview, .pptx → «Поделиться», как сейчас", async () => {
    host();
    const nativePromise = shell();
    app(nativePromise, false);
    vi.stubGlobal("fetch", vi.fn(async () => reply(PPTX, "Unterweisung.pptx")));

    await openFile("/api/briefings/material?id=b1");

    expect(calls(nativePromise)).toEqual(["Filesystem.writeFile", "Share.share", "Filesystem.deleteFile"]);
    expect(getViewerState()).toEqual({ kind: "closed" });
  });

  it("просмотр закрыли, пока файл писался в кэш, — системный просмотр не открывается, копия удалена", async () => {
    host();
    let written!: () => void;
    const nativePromise = vi.fn<Native>((plugin, method, options) => {
      if (plugin === "Filesystem" && method === "writeFile") {
        return new Promise((r) => (written = () => r({ uri: `file:///cache/${options?.path}` })));
      }
      return Promise.resolve({});
    });
    app(nativePromise, true);
    vi.stubGlobal("fetch", vi.fn(async () => reply("application/pdf", "Sotrudniki.pdf")));

    const done = openFile("/api/lists/employees?format=pdf");
    await vi.waitFor(() => expect(calls(nativePromise)).toContain("Filesystem.writeFile"));
    cancelViewer();
    written();
    await done;

    expect(calls(nativePromise)).toEqual(["Filesystem.writeFile", "Filesystem.deleteFile"]);
    expect(nativePromise).toHaveBeenLastCalledWith("Filesystem", "deleteFile", { path: "downloads/Sotrudniki.pdf", directory: "CACHE" });
    expect(getViewerState()).toEqual({ kind: "closed" });
  });

  it("просмотр закрыли, пока системный просмотр отказывал, — «Поделиться» не всплывает", async () => {
    host();
    let refuse!: () => void;
    const nativePromise = vi.fn<Native>((plugin, method, options) => {
      if (plugin === "Filesystem" && method === "writeFile") return Promise.resolve({ uri: `file:///cache/${options?.path}` });
      if (plugin === "FilePreview") return new Promise((_, reject) => (refuse = () => reject(new Error("unsupported"))));
      return Promise.resolve({});
    });
    app(nativePromise, true);
    vi.stubGlobal("fetch", vi.fn(async () => reply(PPTX, "Unterweisung.pptx")));

    const done = openFile("/api/briefings/material?id=b1");
    await vi.waitFor(() => expect(calls(nativePromise)).toContain("FilePreview.open"));
    cancelViewer();
    refuse();
    await done;

    expect(calls(nativePromise)).not.toContain("Share.share");
    expect(getViewerState()).toEqual({ kind: "closed" });
  });
});

describe("openFile на телефоне и планшете в браузере", () => {
  const PHOTO = "https://x.supabase.co/storage/v1/object/sign/fleet/org/v/1732712345678-ab12cd34-schaden.jpg?token=1";

  it("телефон в браузере, картинка → просмотрщик сайта", async () => {
    phone();
    host();
    vi.stubGlobal("fetch", vi.fn(async () => reply("image/jpeg")));

    expect(await openFile(PHOTO)).toBe(true);

    expect(shown()).toMatchObject({ viewer: "image", name: "schaden.jpg" });
    expect(getDownloadState()).toEqual({ kind: "idle" });
  });

  it("хоста просмотра нет (страница вне оболочки) → downloadFile, как сейчас", async () => {
    phone();
    const saved = anchors();
    let release!: (r: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((r) => (release = r))));

    const done = openFile(PHOTO);
    expect(getDownloadState()).toMatchObject({ kind: "busy" });
    release(reply("image/jpeg"));
    await done;

    expect(saved).toEqual(["schaden.jpg"]);
    expect(getViewerState()).toEqual({ kind: "closed" });
    // Прежний путь сам убирает своё «Готовлю файл…».
    expect(getDownloadState()).toEqual({ kind: "idle" });
  });

  it("два быстрых openFile — первый запрос отменён, показан второй файл", async () => {
    phone();
    host();
    const pending: Array<{ signal: AbortSignal; release: (r: Response) => void }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((resolve, reject) => {
            const signal = init.signal as AbortSignal;
            pending.push({ signal, release: resolve });
            // Как настоящий fetch: отмена роняет запрос с AbortError.
            signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
          }),
      ),
    );

    const first = openFile(PHOTO, { name: "A.pdf" });
    const second = openFile(SIGNED, { name: "B.pdf" });
    expect(pending[0].signal.aborted).toBe(true);
    expect(pending[1].signal.aborted).toBe(false);
    pending[1].release(reply("application/pdf"));

    expect(await first).toBe(false);
    expect(await second).toBe(true);
    expect(shown().name).toBe("B.pdf");
    expect(shown().file.name).toBe("B.pdf");
  });

  it("openFile во время долгой выгрузки — выгрузка продолжает busy, просмотр открылся, плашка выгрузки не тронута", async () => {
    phone();
    host();
    let releaseExport!: (r: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        url.startsWith("/api/reports/") ? new Promise<Response>((r) => (releaseExport = r)) : Promise.resolve(reply("application/pdf")),
      ),
    );

    const exporting = downloadFile("/api/reports/employee-dossier?id=e1");
    const busy = getDownloadState();
    expect(busy).toMatchObject({ kind: "busy" });

    expect(await openFile(SIGNED, { name: "Führerschein.pdf" })).toBe(true);
    expect(shown()).toMatchObject({ viewer: "pdf", name: "Führerschein.pdf" });
    expect(getDownloadState()).toBe(busy);
    // Защита выгрузки цела: повторное нажатие — не второй запрос.
    expect(await downloadFile("/api/reports/employee-dossier?id=e1")).toBe(false);

    releaseExport(new Response("x", { status: 403 }));
    await exporting;
    expect(getDownloadState()).toEqual({ kind: "error", key: "dlErrNoRight" });
  });

  it("имя по адресу без технического префикса", async () => {
    phone();
    host();
    vi.stubGlobal("fetch", vi.fn(async () => reply("application/pdf")));

    const done = openSigned(SIGNED, undefined);
    expect(getViewerState()).toMatchObject({ kind: "loading", name: "scan.pdf" });
    await done;

    expect(shown().file.name).toBe("scan.pdf");
  });
});

describe("«открыть» отменили или не вышло — ответ внутри просмотра", () => {
  it("cancelViewer во время запроса — presentFile не звался, Share не звался", async () => {
    host();
    const nativePromise = shell();
    app(nativePromise, false);
    let release!: (r: Response) => void;
    // Ответ уже в пути и отмену не слышит — отказаться от него должен сам загрузчик.
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((r) => (release = r))));

    const done = openFile("/api/briefings/material?id=b1");
    cancelViewer();
    release(reply(PPTX, "Unterweisung.pptx"));

    expect(await done).toBe(false);
    expect(nativePromise).not.toHaveBeenCalled();
    expect(getViewerState()).toEqual({ kind: "closed" });
    expect(getDownloadState()).toEqual({ kind: "idle" });
  });

  it("Storage ответил 400 → error с viewerLinkExpired, refresh: true", async () => {
    phone();
    host();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ statusCode: "400", error: "InvalidJWT", message: '"exp" claim timestamp check failed' }), {
            status: 400,
            headers: { "content-type": "application/json" },
          }),
      ),
    );

    await openFile(SIGNED, { name: "Führerschein.pdf" });

    expect(getViewerState()).toMatchObject({ kind: "error", key: "viewerLinkExpired", refresh: true, name: "Führerschein.pdf" });
    expect(getDownloadState()).toEqual({ kind: "idle" });
  });

  it("протухла ссылка из ответа маршрута { url, fileName } — тоже viewerLinkExpired; у выгрузки — прежний текст", async () => {
    phone();
    host();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.startsWith("/api/")
          ? new Response(JSON.stringify({ url: SIGNED, fileName: "Personalfragebogen.pdf" }), { headers: { "content-type": "application/json" } })
          : new Response("{}", { status: 403, headers: { "content-type": "application/json" } }),
      ),
    );

    await openFile("/api/personnel/fragebogen?id=e1");
    expect(getViewerState()).toMatchObject({ kind: "error", key: "viewerLinkExpired", refresh: true });

    await downloadFile("/api/personnel/fragebogen?id=e1");
    expect(getDownloadState()).toEqual({ kind: "error", key: "dlErrBuild" });
  });

  it("JSON маршрута со ссылкой на чужой адрес — второго запроса нет, dlErrBuild", async () => {
    phone();
    host();
    const f = vi.fn(async () =>
      new Response(JSON.stringify({ url: "https://evil.example/storage/v1/object/sign/x.pdf", fileName: "x.pdf" }), {
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", f);

    await openFile("/api/personnel/fragebogen?id=e1");
    expect(f).toHaveBeenCalledTimes(1);
    expect(getViewerState()).toMatchObject({ kind: "error", key: "dlErrBuild" });

    await downloadFile("/api/personnel/fragebogen?id=e1");
    expect(f).toHaveBeenCalledTimes(2);
    expect(getDownloadState()).toEqual({ kind: "error", key: "dlErrBuild" });
  });

  it("403 от /api → dlErrNoRight, без «Обновить»", async () => {
    phone();
    host();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("Forbidden", { status: 403 })));

    await openFile("/api/reports/repairs?format=pdf");

    expect(getViewerState()).toMatchObject({ kind: "error", key: "dlErrNoRight", refresh: false });
    expect(getDownloadState()).toEqual({ kind: "idle" });
  });

  it("сеть оборвалась → rptErrNetwork в просмотре", async () => {
    phone();
    host();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Load failed");
      }),
    );

    expect(await openSigned(SIGNED, "Rechnung.pdf")).toBe(false);

    expect(getViewerState()).toMatchObject({ kind: "error", key: "rptErrNetwork", refresh: false });
  });
});

describe("копии файлов в кэше приложения не копятся", () => {
  const doc = () => new File([new Uint8Array([37, 80, 68, 70])], "Sotrudniki.pdf", { type: "application/pdf" });

  it("shareNative удаляет файл после меню — и когда человек меню просто закрыл", async () => {
    const nativePromise = shell();
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true, nativePromise });
    await deliverFile(doc());
    expect(calls(nativePromise)).toEqual(["Filesystem.writeFile", "Share.share", "Filesystem.deleteFile"]);
    expect(nativePromise).toHaveBeenLastCalledWith("Filesystem", "deleteFile", { path: "downloads/Sotrudniki.pdf", directory: "CACHE" });

    const cancelled = vi.fn<Native>(async (plugin) => {
      if (plugin === "Share") throw new Error("Share canceled");
      return { uri: "file:///cache/downloads/Sotrudniki.pdf" };
    });
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true, nativePromise: cancelled });
    await deliverFile(doc());
    expect(calls(cancelled)).toEqual(["Filesystem.writeFile", "Share.share", "Filesystem.deleteFile"]);
    expect(getDownloadState()).toEqual({ kind: "idle" });
  });

  it("sweepNativeDownloads зовёт rmdir и молчит при ошибке", async () => {
    const nativePromise = vi.fn(async () => {
      throw new Error("Folder does not exist.");
    });
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true, nativePromise });

    await expect(sweepNativeDownloads()).resolves.toBeUndefined();
    expect(nativePromise).toHaveBeenCalledWith("Filesystem", "rmdir", { path: "downloads", directory: "CACHE", recursive: true });
  });

  it("вне приложения sweepNativeDownloads ничего не делает", async () => {
    const nativePromise = vi.fn(async () => ({}));
    vi.stubGlobal("Capacitor", { isNativePlatform: () => false, nativePromise });

    await sweepNativeDownloads();
    expect(nativePromise).not.toHaveBeenCalled();
  });
});

describe("«Поделиться» и «Скачать» для просмотра", () => {
  const doc = () => new File([new Uint8Array([37, 80, 68, 70])], "Sotrudniki.pdf", { type: "application/pdf" });

  it("в приложении — нативное меню; плашку выгрузок не трогает, сбой — отказом промиса", async () => {
    const nativePromise = shell();
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true, nativePromise });
    const seen: string[] = [];
    const off = subscribeDownload(() => seen.push(getDownloadState().kind));

    expect(canShareFile(doc())).toBe(true);
    expect(canSaveFile()).toBe(false);
    await shareFile(doc());
    expect(calls(nativePromise)).toEqual(["Filesystem.writeFile", "Share.share", "Filesystem.deleteFile"]);

    vi.stubGlobal("Capacitor", {
      isNativePlatform: () => true,
      nativePromise: vi.fn(async () => {
        throw new Error("disk full");
      }),
    });
    await expect(shareFile(doc())).rejects.toThrow("disk full");
    off();
    expect(seen).toEqual([]);
  });

  it("в браузере — navigator.share: закрыл меню — не ошибка, иной отказ — ошибкой", async () => {
    const share = vi.fn<(data: ShareData) => Promise<void>>(async () => {});
    vi.stubGlobal("navigator", { userAgent: IPHONE, maxTouchPoints: 5, share, canShare: () => true });

    expect(canShareFile(doc())).toBe(true);
    await shareFile(doc());
    expect(share).toHaveBeenCalledWith({ files: [expect.any(File)] });

    share.mockRejectedValueOnce(new DOMException("closed", "AbortError"));
    await expect(shareFile(doc())).resolves.toBeUndefined();
    share.mockRejectedValueOnce(new DOMException("no gesture", "NotAllowedError"));
    await expect(shareFile(doc())).rejects.toThrow("no gesture");
    expect(getDownloadState()).toEqual({ kind: "idle" });
  });

  it("браузер без navigator.canShare — «Поделиться» нет", () => {
    pc();
    expect(canShareFile(doc())).toBe(false);
  });

  it("«Скачать» — a[download]; есть в браузере, нет на ярлыке iPhone «Домой»", () => {
    const saved = anchors();
    phone();
    expect(canSaveFile()).toBe(true);
    saveFile(doc());
    expect(saved).toEqual(["Sotrudniki.pdf"]);

    vi.stubGlobal("navigator", { userAgent: IPHONE, maxTouchPoints: 5, standalone: true });
    expect(canSaveFile()).toBe(false);
  });
});

describe("запасной путь «открыть» не трогает плашку выгрузки (спек § 6.2)", () => {
  it("«открыть» .pptx в приложении без FilePreview во время выгрузки — выгрузка остаётся busy, «Поделиться» открыт, просмотр закрыт после меню", async () => {
    host();
    let closeMenu!: () => void;
    const nativePromise = vi.fn<Native>((plugin, method, options) => {
      if (plugin === "Filesystem" && method === "writeFile") return Promise.resolve({ uri: `file:///cache/${options?.path}` });
      if (plugin === "Share") return new Promise((r) => (closeMenu = () => r({ activityType: "save" })));
      return Promise.resolve({});
    });
    app(nativePromise, false);
    const job: { release: (r: Response) => void } = { release: () => {} };
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        url.startsWith("/api/reports/")
          ? new Promise<Response>((r) => (job.release = r))
          : Promise.resolve(reply(PPTX, "Unterweisung.pptx")),
      ),
    );

    const exporting = downloadFile("/api/reports/employee-dossier?id=e1");
    const busy = getDownloadState();
    expect(busy).toMatchObject({ kind: "busy" });

    const opening = openFile("/api/briefings/material?id=b1");
    await vi.waitFor(() => expect(calls(nativePromise)).toContain("Share.share"));
    // Меню поверх просмотра: тот ещё в «загрузке», у выгрузки — своё «Готовлю файл…».
    expect(getViewerState()).toMatchObject({ kind: "loading" });
    expect(getDownloadState()).toBe(busy);

    closeMenu();
    await opening;
    expect(getViewerState()).toEqual({ kind: "closed" });
    expect(getDownloadState()).toBe(busy);
    // Защита выгрузки цела: повторное нажатие — не второй запрос.
    expect(await downloadFile("/api/reports/employee-dossier?id=e1")).toBe(false);

    job.release(new Response("x", { status: 403 }));
    await exporting;
    expect(getDownloadState()).toEqual({ kind: "error", key: "dlErrNoRight" });
  });

  it("«Поделиться» в запасном пути не вышло — dlErrBuild в просмотре, плашка выгрузки не тронута", async () => {
    host();
    const nativePromise = vi.fn<Native>(async (plugin, method, options) => {
      if (plugin === "Filesystem" && method === "writeFile") return { uri: `file:///cache/${options?.path}` };
      if (plugin === "Share") throw new Error("Unable to present the share sheet");
      return {};
    });
    app(nativePromise, false);
    const job: { release: (r: Response) => void } = { release: () => {} };
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        url.startsWith("/api/reports/")
          ? new Promise<Response>((r) => (job.release = r))
          : Promise.resolve(reply(PPTX, "Unterweisung.pptx")),
      ),
    );

    const exporting = downloadFile("/api/reports/employee-dossier?id=e1");
    const busy = getDownloadState();
    const seen: string[] = [];
    const off = subscribeDownload(() => seen.push(getDownloadState().kind));

    await openFile("/api/briefings/material?id=b1");
    off();

    expect(getViewerState()).toMatchObject({ kind: "error", key: "dlErrBuild", refresh: false, name: "material" });
    expect(seen).toEqual([]);
    expect(getDownloadState()).toBe(busy);
    // Копия в кэше не осталась и после сбоя.
    expect(calls(nativePromise)).toEqual(["Filesystem.writeFile", "Share.share", "Filesystem.deleteFile"]);

    job.release(new Response("x", { status: 403 }));
    await exporting;
  });

  it("просмотр закрыли, пока файл писался для «Поделиться», — меню не открывается, копия удалена", async () => {
    host();
    let written!: () => void;
    const nativePromise = vi.fn<Native>((plugin, method, options) => {
      if (plugin === "Filesystem" && method === "writeFile") {
        return new Promise((r) => (written = () => r({ uri: `file:///cache/${options?.path}` })));
      }
      return Promise.resolve({});
    });
    app(nativePromise, false);
    vi.stubGlobal("fetch", vi.fn(async () => reply(PPTX, "Unterweisung.pptx")));

    const done = openFile("/api/briefings/material?id=b1");
    await vi.waitFor(() => expect(calls(nativePromise)).toContain("Filesystem.writeFile"));
    cancelViewer();
    written();
    await done;

    expect(calls(nativePromise)).toEqual(["Filesystem.writeFile", "Filesystem.deleteFile"]);
    expect(getViewerState()).toEqual({ kind: "closed" });
    expect(getDownloadState()).toEqual({ kind: "idle" });
  });
});

describe("тип по имени, когда хранилище его не знает (вложения чата — octet-stream)", () => {
  const CHAT = "https://x.supabase.co/storage/v1/object/sign/chat/c/u/ab12cd34-Rechnung.pdf?token=1";

  it("чат: PDF как application/octet-stream с именем Rechnung.pdf → просмотрщик сайта (pdf)", async () => {
    phone();
    host();
    vi.stubGlobal("fetch", vi.fn(async () => reply("application/octet-stream")));

    await openSigned(CHAT, "Rechnung.pdf");

    expect(shown()).toMatchObject({ viewer: "pdf" });
    expect(shown().file.name).toBe("Rechnung.pdf");
    expect(shown().file.type).toBe("application/pdf");
  });

  it("тип не выдумываем: Word из чата остаётся octet-stream и уходит прежним путём, плашку не трогая; выгрузка тип не меняет", async () => {
    const saved = anchors();
    const created = vi.mocked(URL.createObjectURL);
    phone();
    host();
    vi.stubGlobal("fetch", vi.fn(async () => reply("application/octet-stream")));
    const seen: string[] = [];
    const off = subscribeDownload(() => seen.push(getDownloadState().kind));

    await openSigned(CHAT.replace("Rechnung.pdf", "Bericht.docx"), "Bericht.docx");
    off();
    expect(saved).toEqual(["Bericht.docx"]);
    expect((created.mock.calls[0][0] as File).type).toBe("application/octet-stream");
    expect(getViewerState()).toEqual({ kind: "closed" });
    expect(seen).toEqual([]);

    // На ПК тот же PDF из чата — прежнее скачивание, тип как отдало хранилище.
    pc();
    await openSigned(CHAT, "Rechnung.pdf");
    expect(saved).toEqual(["Bericht.docx", "Rechnung.pdf"]);
    expect((created.mock.calls[1][0] as File).type).toBe("application/octet-stream");
  });
});

describe("отмена и предел ожидания без AbortSignal.timeout/any (iOS 15 — 17.3)", () => {
  /** Старый Safari: AbortSignal.timeout — только с 16, AbortSignal.any — с 17.4; приложение ставится с iOS 15. */
  function oldSafari() {
    for (const key of ["timeout", "any"] as const) {
      const own = Object.getOwnPropertyDescriptor(AbortSignal, key);
      Object.defineProperty(AbortSignal, key, { value: undefined, configurable: true, writable: true });
      restores.push(() => {
        if (own) Object.defineProperty(AbortSignal, key, own);
        else delete (AbortSignal as unknown as Record<string, unknown>)[key];
      });
    }
  }

  /** Запрос, который ждёт; отмену слышит, как настоящий fetch. */
  function hangingFetch() {
    const seen: AbortSignal[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            const signal = init.signal as AbortSignal;
            seen.push(signal);
            const fail = () => reject(new DOMException("aborted", "AbortError"));
            if (signal.aborted) fail();
            else signal.addEventListener("abort", fail);
          }),
      ),
    );
    return seen;
  }

  it("без AbortSignal.timeout и AbortSignal.any openSigned на телефоне доходит до showFile", async () => {
    oldSafari();
    phone();
    host();
    vi.stubGlobal("fetch", vi.fn(async () => reply("application/pdf")));

    await openSigned(SIGNED, "Rechnung.pdf");

    expect(shown()).toMatchObject({ viewer: "pdf", name: "Rechnung.pdf" });
  });

  it("отмена во время запроса обрывает fetch — и без AbortSignal.any", async () => {
    oldSafari();
    phone();
    host();
    const seen = hangingFetch();

    const done = openSigned(SIGNED, "Rechnung.pdf");
    expect(seen[0].aborted).toBe(false);
    cancelViewer();

    expect(seen[0].aborted).toBe(true);
    expect(await done).toBe(false);
    expect(getViewerState()).toEqual({ kind: "closed" });
  });

  it("отмена, случившаяся раньше запроса, обрывает его сразу", async () => {
    phone();
    host();
    const seen = hangingFetch();
    const real = vi.mocked(beginViewer).getMockImplementation()!;
    vi.mocked(beginViewer).mockImplementationOnce((name: string) => {
      const view = real(name);
      cancelViewer();
      return view;
    });

    expect(await openSigned(SIGNED, "Rechnung.pdf")).toBe(false);

    expect(seen[0].aborted).toBe(true);
    expect(getViewerState()).toEqual({ kind: "closed" });
  });

  it("downloadFile по-прежнему ждёт не дольше 310 с: предел вышел — запрос оборван, «rptErrNetwork»", async () => {
    vi.useFakeTimers();
    const seen = hangingFetch();

    const done = downloadFile("/api/reports/employee-dossier?id=e1");
    await vi.advanceTimersByTimeAsync(309_999);
    expect(seen[0].aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(2);

    expect(seen[0].aborted).toBe(true);
    expect(await done).toBe(false);
    expect(getDownloadState()).toEqual({ kind: "error", key: "rptErrNetwork" });
  });

  it("у досье маршрут и Storage — у каждого свой предел: второй запрос не доедает время первого", async () => {
    vi.useFakeTimers();
    const seen: AbortSignal[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init: RequestInit) => {
        const signal = init.signal as AbortSignal;
        seen.push(signal);
        return new Promise<Response>((resolve, reject) => {
          signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
          // Маршрут думает 300 с и отдаёт подписанную ссылку; Storage потом молчит.
          if (url.startsWith("/api/")) {
            const json = JSON.stringify({ url: SIGNED, fileName: "Dossier.pdf" });
            setTimeout(() => resolve(new Response(json, { headers: { "content-type": "application/json" } })), 300_000);
          }
        });
      }),
    );

    const done = downloadFile("/api/reports/employee-dossier?id=e1");
    await vi.advanceTimersByTimeAsync(300_000);
    expect(seen).toHaveLength(2);
    // 600 с от нажатия, 300 с второго запроса: предел первого не в счёт, его таймер снят.
    await vi.advanceTimersByTimeAsync(300_000);
    expect(seen[0].aborted).toBe(false);
    expect(seen[1].aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(10_001);

    expect(seen[1].aborted).toBe(true);
    expect(await done).toBe(false);
    expect(getDownloadState()).toEqual({ kind: "error", key: "rptErrNetwork" });
  });
});

describe("имя по адресу: префикс времени у материалов инструктажа", () => {
  it("…/1732712345678-Erste_Hilfe.pptx → Erste_Hilfe.pptx (материал лежит без 8 знаков)", async () => {
    phone();
    host();
    const saved = anchors();
    vi.stubGlobal("fetch", vi.fn(async () => reply(PPTX)));

    const done = openFile("https://x.supabase.co/storage/v1/object/sign/documents/org/briefings/1732712345678-Erste_Hilfe.pptx?token=1");
    expect(getViewerState()).toMatchObject({ kind: "loading", name: "Erste_Hilfe.pptx" });
    await done;

    expect(saved).toEqual(["Erste_Hilfe.pptx"]);
  });
});
