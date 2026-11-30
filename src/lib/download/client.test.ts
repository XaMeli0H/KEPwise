import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActionError } from "@/lib/actions/action-error";
import {
  canSaveFile,
  canShareFile,
  deliverFile,
  dismissDownload,
  downloadFile,
  downloadSigned,
  fileNameFromDisposition,
  nameFromUrl,
  getDownloadState,
  openFile,
  openSigned,
  openSignedAfter,
  saveFile,
  shareFile,
  subscribeDownload,
  sweepNativeDownloads,
  systemPreviewAllowed,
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

/** Пути Filesystem-вызовов `method` по порядку. */
const pathsOf = (m: { mock: { calls: unknown[][] } }, method: string) =>
  m.mock.calls
    .filter(([plugin, name]) => plugin === "Filesystem" && name === method)
    .map(([, , options]) => (options as { path?: string } | undefined)?.path);

/** Копия попытки: своя папка в `downloads/`, имя файла как было (ревью 29.11). */
const attemptPath = (name: string) => expect.stringMatching(new RegExp(`^downloads/[^/]+/${name.replace(/\./g, "\\.")}$`));
const attemptUri = (name: string) => expect.stringMatching(new RegExp(`^file:///cache/downloads/[^/]+/${name.replace(/\./g, "\\.")}$`));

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
      path: attemptPath("Sotrudniki.pdf"),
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
  it("общий тип (zip, text/plain) не заменяет известное расширение", () => {
    expect(withExtension("Abrechnung.xlsx", "application/zip")).toBe("Abrechnung.xlsx");
    expect(withExtension("data.csv", "text/plain")).toBe("data.csv");
    expect(withExtension("bericht", "application/zip")).toBe("bericht.zip");
  });
  it("своё расширение остаётся; jpg и jpeg — одно и то же", () => {
    expect(withExtension("Scan.pdf", "application/pdf")).toBe("Scan.pdf");
    expect(withExtension("foto.jpeg", "image/jpeg")).toBe("foto.jpeg");
  });
});

describe("withExtension — выгрузки на ПК называются как до просмотра (main)", () => {
  it("режим скачивания: любое своё «расширение» остаётся, чужое не заменяется", () => {
    expect(withExtension("IMG_0123.HEIC", "image/jpeg", "download")).toBe("IMG_0123.HEIC");
    expect(withExtension("Anhörungsbogen 12.03.2026", "application/pdf", "download")).toBe("Anhörungsbogen 12.03.2026");
    expect(withExtension("versicherungsschein", "application/pdf", "download")).toBe("versicherungsschein.pdf");
  });
  it("htm — известное расширение: «bericht.htm» с типом pdf заменяется при открытии", () => {
    expect(withExtension("bericht.htm", "application/pdf")).toBe("bericht.pdf");
  });
  it("ПК: downloadSigned не переименовывает файл с чужим расширением", async () => {
    pc();
    const saved = anchors();
    vi.stubGlobal("fetch", vi.fn(async () => reply("image/jpeg")));
    await downloadSigned(SIGNED, "IMG_0123.HEIC");
    expect(saved).toEqual(["IMG_0123.HEIC"]);
  });
  it("телефон: открытие чужое расширение заменяет", async () => {
    phone();
    host();
    vi.stubGlobal("fetch", vi.fn(async () => reply("image/jpeg")));
    await openSigned(SIGNED, "IMG_0123.HEIC");
    expect(shown().file.name).toBe("IMG_0123.jpg");
  });
});

describe("отказ хранилища — словами, а не сырым кодом (не истёк срок)", () => {
  it("404 от Storage с JSON-телом → dlErrBuild; 403 — по-прежнему viewerLinkExpired", async () => {
    phone();
    host();
    const body = (status: number) =>
      vi.fn(async () => new Response(JSON.stringify({ statusCode: String(status), error: "not_found" }), { status, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", body(404));
    await openFile(SIGNED, { name: "a.pdf" });
    expect(getViewerState()).toMatchObject({ kind: "error", key: "dlErrBuild" });
    cancelViewer();
    vi.stubGlobal("fetch", body(403));
    await openFile(SIGNED, { name: "a.pdf" });
    expect(getViewerState()).toMatchObject({ kind: "error", key: "viewerLinkExpired" });
  });
  it("свой маршрут с JSON-ошибкой — код как раньше", async () => {
    phone();
    host();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "dlErrNoRight" }), { status: 404, headers: { "content-type": "application/json" } })));
    await openFile("/api/x", { name: "a.pdf" });
    expect(getViewerState()).toMatchObject({ kind: "error", key: "dlErrNoRight" });
  });
});

describe("подсказка типа от перехватчика ссылок — когда хранилище отдало octet-stream", () => {
  it("имя без расширения + typeHint pdf → просмотр pdf с именем .pdf", async () => {
    phone();
    host();
    vi.stubGlobal("fetch", vi.fn(async () => reply("application/octet-stream")));
    await openFile(SIGNED, { name: "Bußgeldbescheid", typeHint: "pdf" });
    expect(shown()).toMatchObject({ viewer: "pdf" });
    expect(shown().file.name).toBe("Bußgeldbescheid.pdf");
    expect(shown().file.type).toBe("application/pdf");
  });
  it("без подсказки — как раньше (handOver); ПК подсказку не читает", async () => {
    pc();
    const saved = anchors();
    vi.stubGlobal("fetch", vi.fn(async () => reply("application/octet-stream")));
    await openFile(SIGNED, { name: "Bußgeldbescheid", typeHint: "pdf" });
    expect(saved).toEqual(["Bußgeldbescheid"]);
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
      path: attemptPath("Sotrudniki.pdf"),
      data: expect.any(String),
      directory: "CACHE",
      recursive: true,
    });
    expect(nativePromise).toHaveBeenNthCalledWith(2, "FilePreview", "open", {
      uri: attemptUri("Sotrudniki.pdf"),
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
      files: [attemptUri("Brandschutz.pptx")],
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
    expect(nativePromise).toHaveBeenLastCalledWith("Filesystem", "deleteFile", { path: pathsOf(nativePromise, "writeFile")[0], directory: "CACHE" });
    expect(pathsOf(nativePromise, "writeFile")[0]).toEqual(attemptPath("Sotrudniki.pdf"));
    expect(getViewerState()).toEqual({ kind: "closed" });
  });

  it("просмотр закрыли, пока системный просмотр отказывал, — «Поделиться» не всплывает", async () => {
    host();
    let refuse!: () => void;
    const nativePromise = vi.fn<Native>((plugin, method, options) => {
      if (plugin === "Filesystem" && method === "writeFile") return Promise.resolve({ uri: `file:///cache/${options?.path}` });
      if (plugin === "FilePreview" && method === "open") return new Promise((_, reject) => (refuse = () => reject(new Error("unsupported"))));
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

describe("openFile в приложении: QuickLook ещё встаёт на экран (FilePreview.cancel)", () => {
  /** Оболочка, где open ждёт показа, а cancel отменяет его, как настоящий плагин: open → «cancelled». */
  function slowShell(cancel: "works" | "missing" = "works") {
    let show!: () => void;
    let drop!: () => void;
    const nativePromise = vi.fn<Native>((plugin, method, options) => {
      if (plugin === "Filesystem" && method === "writeFile") return Promise.resolve({ uri: `file:///cache/${options?.path}` });
      if (plugin === "FilePreview" && method === "open") {
        return new Promise((resolve, reject) => {
          show = () => resolve({});
          drop = () => reject(Object.assign(new Error("Preview cancelled"), { code: "cancelled" }));
        });
      }
      if (plugin === "FilePreview" && method === "cancel") {
        if (cancel === "missing") return Promise.reject(new Error("not implemented"));
        drop();
        return Promise.resolve({});
      }
      return Promise.resolve({});
    });
    return { nativePromise, show: () => show(), drop: () => drop() };
  }

  /** «Открыть», дождавшись, пока open ушёл в оболочку. Промис — в объекте: async-функция,
   *  вернувшая его как есть, ждала бы конца самого «открыть». */
  async function opening(nativePromise: ReturnType<typeof slowShell>["nativePromise"], type = "application/pdf") {
    host();
    app(nativePromise, true);
    vi.stubGlobal("fetch", vi.fn(async () => reply(type, type === PPTX ? "Unterweisung.pptx" : "Sotrudniki.pdf")));
    const done = openFile("/api/lists/employees?format=pdf");
    await vi.waitFor(() => expect(calls(nativePromise)).toContain("FilePreview.open"));
    return { done };
  }

  it("✕ в «загрузке» — оболочке уходит cancel, запасного пути нет", async () => {
    const { nativePromise } = slowShell();
    const { done } = await opening(nativePromise);

    cancelViewer(); // ✕ (и «назад», и другая страница — тот же cancelViewer хоста)
    await done;

    expect(calls(nativePromise)).toEqual(["Filesystem.writeFile", "FilePreview.open", "FilePreview.cancel"]);
    expect(getViewerState()).toEqual({ kind: "closed" });
  });

  it("новое «открыть» во время показа — прежний показ отменяется", async () => {
    const { nativePromise } = slowShell();
    const { done } = await opening(nativePromise);

    const next = beginViewer("Andere.pdf");
    await done;

    expect(calls(nativePromise)).toContain("FilePreview.cancel");
    // Новое нажатие не тронуто: его «загрузка» стоит.
    expect(getViewerState()).toMatchObject({ kind: "loading", seq: next?.seq, name: "Andere.pdf" });
  });

  it("показ отменил замок (open → «cancelled») — ни просмотрщика сайта, ни «Поделиться», «загрузка» закрыта", async () => {
    const { nativePromise, drop } = slowShell();
    const { done } = await opening(nativePromise);

    drop(); // нажатие ещё в силе, а показ отменён на стороне оболочки
    expect(await done).toBe(true);

    expect(calls(nativePromise)).toEqual(["Filesystem.writeFile", "FilePreview.open"]);
    expect(getViewerState()).toEqual({ kind: "closed" });
  });

  it(".pptx: отменённый показ не уходит в «Поделиться»", async () => {
    const { nativePromise, drop } = slowShell();
    const { done } = await opening(nativePromise, PPTX);

    drop();
    await done;

    expect(calls(nativePromise)).not.toContain("Share.share");
    expect(getViewerState()).toEqual({ kind: "closed" });
  });

  it("обычный показ — cancel не зовётся, и после показа тоже", async () => {
    const { nativePromise, show } = slowShell();
    const { done } = await opening(nativePromise);

    show();
    expect(await done).toBe(true);
    // Закрытие своей «загрузки» после показа — не повод отменять показанное окно.
    expect(calls(nativePromise)).toEqual(["Filesystem.writeFile", "FilePreview.open"]);
    expect(getViewerState()).toEqual({ kind: "closed" });

    cancelViewer();
    expect(calls(nativePromise)).not.toContain("FilePreview.cancel");
  });

  it("оболочка без cancel (сборка до него) — отказ cancel молча, окно покажется, как раньше", async () => {
    const { nativePromise, show } = slowShell("missing");
    const { done } = await opening(nativePromise);

    cancelViewer();
    show();
    await done;

    expect(calls(nativePromise)).toEqual(["Filesystem.writeFile", "FilePreview.open", "FilePreview.cancel"]);
    expect(getViewerState()).toEqual({ kind: "closed" });
  });
});

describe("копия в кэше — своя у каждой попытки (ревью 29.11)", () => {
  it("две попытки с одним именем — разные пути; уборка первой не трогает копию второй", async () => {
    host();
    // Меню «Поделиться» каждой попытки ждёт, пока его закроют (как настоящее).
    const menus: Array<() => void> = [];
    const nativePromise = vi.fn<Native>((plugin, method, options) => {
      if (plugin === "Filesystem" && method === "writeFile") return Promise.resolve({ uri: `file:///cache/${options?.path}` });
      if (plugin === "Share") return new Promise((r) => menus.push(() => r({})));
      return Promise.resolve({});
    });
    app(nativePromise, false);
    vi.stubGlobal("fetch", vi.fn(async () => reply(PPTX, "Unterweisung.pptx")));

    const first = openFile("/api/briefings/material?id=b1");
    await vi.waitFor(() => expect(menus).toHaveLength(1));
    const second = openFile("/api/briefings/material?id=b1");
    await vi.waitFor(() => expect(menus).toHaveLength(2));

    const [one, two] = pathsOf(nativePromise, "writeFile");
    expect(one).toEqual(attemptPath("Unterweisung.pptx"));
    expect(two).toEqual(attemptPath("Unterweisung.pptx"));
    expect(one).not.toBe(two);

    // Меню первой попытки закрыли — уходит её копия, копия второй (её меню открыто) цела.
    menus[0]();
    await first;
    expect(pathsOf(nativePromise, "deleteFile")).toEqual([one]);

    menus[1]();
    await second;
    expect(pathsOf(nativePromise, "deleteFile")).toEqual([one, two]);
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
    expect(nativePromise).toHaveBeenLastCalledWith("Filesystem", "deleteFile", { path: pathsOf(nativePromise, "writeFile")[0], directory: "CACHE" });
    expect(pathsOf(nativePromise, "writeFile")[0]).toEqual(attemptPath("Sotrudniki.pdf"));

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

/** Ответ, который придёт, когда скажет тест. */
function later<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("openSignedAfter — ссылку берут уже в открытом просмотре (QA U1, спек § 6.2)", () => {
  const OTHER = SIGNED.replace("scan.pdf", "zweit.pdf");

  it("просмотр открыт сразу по нажатию, ссылка — одним вызовом; файл приходит в тот же просмотр", async () => {
    phone();
    host();
    const fetchMock = vi.fn(async () => reply("application/pdf"));
    vi.stubGlobal("fetch", fetchMock);
    const link = later<{ url: string; name: string }>();
    const getUrl = vi.fn(() => link.promise);

    const done = openSignedAfter("Счёт", Date.now(), getUrl);
    expect(getViewerState()).toMatchObject({ kind: "loading", name: "Счёт" });
    expect(getUrl).toHaveBeenCalledTimes(1);
    const { seq } = getViewerState() as { seq: number };

    link.resolve({ url: SIGNED, name: "Rechnung 4711.pdf" });
    expect(await done).toBe(true);
    expect(shown()).toMatchObject({ seq, viewer: "pdf" });
    expect(shown().file.name).toBe("Rechnung 4711.pdf");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getUrl).toHaveBeenCalledTimes(1);
    expect(beginViewer).toHaveBeenCalledTimes(1);
  });

  it("ушёл, пока сервер выдавал ссылку (✕, «назад», другая страница), — ни запроса файла, ни показа", async () => {
    phone();
    host();
    const fetchMock = vi.fn(async () => reply("application/pdf"));
    vi.stubGlobal("fetch", fetchMock);
    const link = later<string>();

    const done = openSignedAfter("Datei öffnen", Date.now(), () => link.promise);
    cancelViewer();
    link.resolve(SIGNED);

    expect(await done).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(getViewerState()).toEqual({ kind: "closed" });
  });

  it("второе нажатие, пока первое ждёт ссылку, — побеждает второе: поздний ответ первого отброшен", async () => {
    phone();
    host();
    const fetchMock = vi.fn(async () => reply("application/pdf"));
    vi.stubGlobal("fetch", fetchMock);
    const first = later<string>();
    const second = later<{ url: string; name: string }>();

    const a = openSignedAfter("A", Date.now(), () => first.promise);
    const b = openSignedAfter("B", Date.now(), () => second.promise);
    // Первый ответ пришёл раньше второго — но его нажатие уже не в силе
    first.resolve(SIGNED);
    expect(await a).toBe(false);
    expect(getViewerState()).toMatchObject({ kind: "loading", name: "B" });
    expect(fetchMock).not.toHaveBeenCalled();

    second.resolve({ url: OTHER, name: "B.pdf" });
    expect(await b).toBe(true);
    expect(shown().file.name).toBe("B.pdf");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(OTHER, expect.objectContaining({ cache: "no-store" }));
  });

  it("сервер отказал кодом (ActionError) — причина словами в просмотре; ушёл до отказа — ничего не всплывает", async () => {
    phone();
    host();
    expect(
      await openSignedAfter("Datei öffnen", Date.now(), async () => {
        throw new ActionError("maErrRestrictedAdminOnly");
      }),
    ).toBe(false);
    expect(getViewerState()).toMatchObject({ kind: "error", key: "maErrRestrictedAdminOnly", refresh: false, name: "Datei öffnen" });

    // Прод-сборка: текст стёрт, код — в digest
    const stripped = Object.assign(new Error("Minified React error #441"), { digest: "Unauthorized" });
    await openSignedAfter("Datei öffnen", Date.now(), async () => {
      throw stripped;
    });
    expect(getViewerState()).toMatchObject({ kind: "error", key: "Unauthorized" });

    const refusal = later<string>();
    const done = openSignedAfter("Datei öffnen", Date.now(), () => refusal.promise);
    cancelViewer();
    refusal.reject(new ActionError("Forbidden"));
    expect(await done).toBe(false);
    expect(getViewerState()).toEqual({ kind: "closed" });
  });

  it("экран кидает свой ключ словаря («ссылки нет» мастерской) — он и в просмотре", async () => {
    phone();
    host();
    await openSignedAfter("Счёт", Date.now(), async () => {
      throw new Error("invFileNoLink");
    });
    expect(getViewerState()).toMatchObject({ kind: "error", key: "invFileNoLink", name: "Счёт" });
  });

  it("ссылки нет или сбой без кода — «Файл не собрался», а не общее «Ошибка»", async () => {
    phone();
    host();
    await openSignedAfter("Счёт", Date.now(), async () => null);
    expect(getViewerState()).toMatchObject({ kind: "error", key: "dlErrBuild" });
    await openSignedAfter("Счёт", Date.now(), async () => ({ url: null, name: "" }));
    expect(getViewerState()).toMatchObject({ kind: "error", key: "dlErrBuild" });
    await openSignedAfter("Счёт", Date.now(), async () => {
      throw new TypeError("Load failed");
    });
    expect(getViewerState()).toMatchObject({ kind: "error", key: "dlErrBuild" });
  });

  it("ссылка пришла без имени — подпись «загрузки» становится именем файла, как у openSigned", async () => {
    phone();
    host();
    let release!: (r: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((r) => (release = r))));

    const done = openSignedAfter("Datei öffnen", Date.now(), async () => SIGNED);
    await vi.waitFor(() => expect(getViewerState()).toMatchObject({ kind: "loading", name: "scan.pdf" }));
    release(reply("application/pdf"));
    await done;
    expect(shown().file.name).toBe("scan.pdf");
  });

  it("ПК: просмотра нет — ссылка, затем прежнее скачивание (downloadSigned)", async () => {
    pc();
    host();
    const saved = anchors();
    const fetchMock = vi.fn(async () => reply("application/pdf"));
    vi.stubGlobal("fetch", fetchMock);

    expect(await openSignedAfter("Счёт", Date.now(), async () => ({ url: SIGNED, name: "Rechnung.pdf" }))).toBe(true);

    expect(fetchMock).toHaveBeenCalledWith(SIGNED, { cache: "no-store" });
    expect(saved).toEqual(["Rechnung.pdf"]);
    expect(beginViewer).not.toHaveBeenCalled();
    expect(getViewerState()).toEqual({ kind: "closed" });
  });

  it("хоста просмотра нет — прежний путь; отказ того, кто выдаёт ссылку, — отказом промиса, экран покажет его сам", async () => {
    phone();
    const saved = anchors();
    vi.stubGlobal("fetch", vi.fn(async () => reply("application/pdf")));

    expect(await openSignedAfter("Счёт", Date.now(), async () => SIGNED)).toBe(true);
    expect(saved).toEqual(["scan.pdf"]);

    const refusal = new Error("invFileNoLink");
    await expect(
      openSignedAfter("Счёт", Date.now(), async () => {
        throw refusal;
      }),
    ).rejects.toBe(refusal);
    expect(getViewerState()).toEqual({ kind: "closed" });
  });
});

describe("«Поделиться» в приложении: просмотр закрыли, пока файл писался (QA U4)", () => {
  it("wanted() — false: меню не открывается, копия удалена", async () => {
    const nativePromise = shell();
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true, nativePromise });
    const doc = new File([new Uint8Array([37, 80, 68, 70])], "Sotrudniki.pdf", { type: "application/pdf" });

    await shareFile(doc, () => false);

    expect(calls(nativePromise)).toEqual(["Filesystem.writeFile", "Filesystem.deleteFile"]);
  });
});

describe("«открыть» никогда не трогает плашку выгрузок — и на ярлыке iPhone «Домой» (QA U5, спек § 6.2)", () => {
  const CHAT_DOCX = "https://x.supabase.co/storage/v1/object/sign/chat/c/u/ab12cd34-Bericht.docx?token=1";

  /** iPhone, KEPwise с экрана «Домой»: «Поделиться» браузера есть, «Скачать» — нет. */
  function homeScreen(share: (data: ShareData) => Promise<void>) {
    vi.stubGlobal("navigator", { userAgent: IPHONE, maxTouchPoints: 5, standalone: true, canShare: () => true, share });
  }

  it("жест протух (тип не для просмотрщика, файл шёл дольше 3 с) — файл остаётся в просмотре с кнопками; «Готовлю файл…» выгрузки на месте, её защита цела", async () => {
    const share = vi.fn<(data: ShareData) => Promise<void>>(async () => {});
    homeScreen(share);
    host();
    let releaseExport!: (r: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        url.startsWith("/api/reports/") ? new Promise<Response>((r) => (releaseExport = r)) : Promise.resolve(reply("application/octet-stream")),
      ),
    );

    const exporting = downloadFile("/api/reports/employee-dossier?id=e1");
    const busy = getDownloadState();
    expect(busy).toMatchObject({ kind: "busy" });
    const seen: string[] = [];
    const off = subscribeDownload(() => seen.push(getDownloadState().kind));

    expect(await openSigned(CHAT_DOCX, "Bericht.docx", Date.now() - 10_000)).toBe(true);
    off();

    expect(seen).toEqual([]);
    expect(getDownloadState()).toBe(busy);
    expect(share).not.toHaveBeenCalled();
    expect(shown()).toMatchObject({ viewer: null, page: null });
    expect(shown().file.name).toBe("Bericht.docx");
    // Защита выгрузки цела: повторное нажатие — не второй запрос.
    expect(await downloadFile("/api/reports/employee-dossier?id=e1")).toBe(false);

    releaseExport(new Response("x", { status: 403 }));
    await exporting;
  });

  it("меню не открылось (NotAllowedError) — файл остаётся в просмотре, плашка не тронута; человек закрыл меню — просмотр закрыт", async () => {
    const share = vi.fn<(data: ShareData) => Promise<void>>(async () => {
      throw new DOMException("no gesture", "NotAllowedError");
    });
    homeScreen(share);
    host();
    vi.stubGlobal("fetch", vi.fn(async () => reply("application/octet-stream")));
    const seen: string[] = [];
    const off = subscribeDownload(() => seen.push(getDownloadState().kind));

    await openSigned(CHAT_DOCX, "Bericht.docx");
    expect(share).toHaveBeenCalledTimes(1);
    expect(shown()).toMatchObject({ viewer: null });

    share.mockRejectedValueOnce(new DOMException("closed", "AbortError"));
    await openSigned(CHAT_DOCX, "Bericht.docx");
    off();
    expect(getViewerState()).toEqual({ kind: "closed" });
    expect(seen).toEqual([]);
    expect(getDownloadState()).toEqual({ kind: "idle" });
  });
});

describe("системный просмотр после отказа не оставляет копию в кэше (QA S2)", () => {
  it("FilePreview отказал — копия удалена сразу, PDF показывает просмотрщик сайта", async () => {
    host();
    const nativePromise = shell("refused");
    app(nativePromise, true);
    vi.stubGlobal("fetch", vi.fn(async () => reply("application/pdf", "Sotrudniki.pdf")));

    await openFile("/api/lists/employees?format=pdf");

    expect(calls(nativePromise)).toEqual(["Filesystem.writeFile", "FilePreview.open", "Filesystem.deleteFile"]);
    expect(nativePromise).toHaveBeenLastCalledWith("Filesystem", "deleteFile", { path: pathsOf(nativePromise, "writeFile")[0], directory: "CACHE" });
    expect(pathsOf(nativePromise, "writeFile")[0]).toEqual(attemptPath("Sotrudniki.pdf"));
    expect(shown()).toMatchObject({ viewer: "pdf" });
  });
});

describe("системный просмотр — только документы и фото, которые он знает (QA S4, решение В3)", () => {
  const file = (name: string, type = "application/octet-stream") => new File(["x"], name, { type });

  it.each([
    "Scan.pdf",
    "foto.JPG",
    "foto.jpeg",
    "bild.png",
    "bild.gif",
    "bild.webp",
    "IMG_0123.HEIC",
    "IMG_0124.heif",
    "Bericht.doc",
    "Bericht.docx",
    "Liste.xls",
    "Liste.xlsx",
    "Folien.ppt",
    "Folien.pptx",
    "Angebot.pages",
    "Tabelle.numbers",
    "Vortrag.key",
    "Brief.rtf",
    "notiz.txt",
    "daten.csv",
  ])("%s — да", (name) => {
    expect(systemPreviewAllowed(file(name))).toBe(true);
  });

  it.each(["seite.html", "seite.htm", "seite.xhtml", "bild.svg", "modell.usdz", "modell.reality", "archiv.zip", "web.webarchive", "programm.exe", "ohne-endung"])(
    "%s — нет",
    (name) => {
      expect(systemPreviewAllowed(file(name))).toBe(false);
    },
  );

  it("знакомое расширение, но тип со скриптами — нет", () => {
    expect(systemPreviewAllowed(file("x.pdf", "image/svg+xml"))).toBe(false);
    expect(systemPreviewAllowed(file("x.txt", "text/html; charset=utf-8"))).toBe(false);
  });

  it("вложение чата .html в приложении с FilePreview — не в системный просмотр, а «Поделиться», как до ветки", async () => {
    host();
    const nativePromise = shell();
    app(nativePromise, true);
    vi.stubGlobal("fetch", vi.fn(async () => reply("application/octet-stream")));

    await openSigned("https://x.supabase.co/storage/v1/object/sign/chat/c/u/ab12cd34-seite.html?token=1", "seite.html");

    expect(calls(nativePromise)).toEqual(["Filesystem.writeFile", "Share.share", "Filesystem.deleteFile"]);
    expect(getViewerState()).toEqual({ kind: "closed" });
  });

  it("Word из чата в приложении с FilePreview — системный просмотр (спек § 5)", async () => {
    host();
    const nativePromise = shell();
    app(nativePromise, true);
    vi.stubGlobal("fetch", vi.fn(async () => reply("application/octet-stream")));

    await openSigned("https://x.supabase.co/storage/v1/object/sign/chat/c/u/ab12cd34-Bericht.docx?token=1", "Bericht.docx");

    expect(calls(nativePromise)).toEqual(["Filesystem.writeFile", "FilePreview.open"]);
    expect(getViewerState()).toEqual({ kind: "closed" });
  });
});

describe("ответ маршрута ведёт только на http(s) (QA S3)", () => {
  it("JSON со ссылкой blob: своей страницы — второго запроса нет, dlErrBuild", async () => {
    phone();
    host();
    const f = vi.fn(async () =>
      new Response(JSON.stringify({ url: `blob:${location.origin}/3b26f069-79a3-4046`, fileName: "x.pdf" }), {
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", f);

    await openFile("/api/personnel/fragebogen?id=e1");

    expect(f).toHaveBeenCalledTimes(1);
    expect(getViewerState()).toMatchObject({ kind: "error", key: "dlErrBuild" });
  });
});

describe("nameFromUrl: нечитаемое имя — Dokument (решение владельца №196)", () => {
  const u = (n: string) => `https://x.supabase.co/storage/v1/object/sign/b/${n}`;
  it("одни «_» → Dokument с расширением", () => {
    expect(nameFromUrl(u("1712345678901-abcd1234-_______.pdf"))).toBe("Dokument.pdf");
  });
  it("слово с дырой → Dokument", () => {
    expect(nameFromUrl(u("1712345678901-abcd1234-F_hrungszeugnis.pdf"))).toBe("Dokument.pdf");
  });
  it("читаемое имя остаётся", () => {
    expect(nameFromUrl(u("1712345678901-abcd1234-Unfallfoto.jpg"))).toBe("Unfallfoto.jpg");
    expect(nameFromUrl(u("1712345678901-abcd1234-Erste_Hilfe.pdf"))).toBe("Erste_Hilfe.pdf");
  });
  it("без расширения", () => {
    expect(nameFromUrl(u("1712345678901-abcd1234-_______"))).toBe("Dokument");
    expect(nameFromUrl(u("1712345678901-abcd1234-Unfallfoto"))).toBe("Unfallfoto");
  });
  it("номер без «_» остаётся, хоть букв меньше трёх", () => {
    expect(nameFromUrl(u("1712345678901-abcd1234-2026-0412.pdf"))).toBe("2026-0412.pdf");
    expect(nameFromUrl(u("1712345678901-abcd1234-RE-4711.pdf"))).toBe("RE-4711.pdf");
  });
  it("выгрузка (ПК) — имя как на main, без подмены на Dokument", () => {
    expect(nameFromUrl(u("1712345678901-abcd1234-unterweisung_vorlage.pdf"), "download")).toBe("unterweisung_vorlage.pdf");
    expect(nameFromUrl(u("1712345678901-abcd1234-_______.pdf"), "download")).toBe("_______.pdf");
  });
  it("пустое имя — KEPwise", () => {
    expect(nameFromUrl("https://x.supabase.co/storage/v1/object/sign/b/")).toBe("KEPwise");
  });
});
