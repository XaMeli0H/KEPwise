import { afterEach, describe, expect, it, vi } from "vitest";
import { deliverFile, dismissDownload, downloadFile, fileNameFromDisposition, getDownloadState, withExtension } from "./client";

afterEach(() => {
  vi.unstubAllGlobals();
  dismissDownload();
  dismissDownload();
});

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
  it("имя с расширением не трогаем", () => {
    expect(withExtension("Tourenplanung – KW 46 2026.pdf", "application/pdf")).toBe("Tourenplanung – KW 46 2026.pdf");
    expect(withExtension("scan.JPG", "image/png")).toBe("scan.JPG");
  });
  it("неизвестный тип — имя как есть", () => {
    expect(withExtension("datei", "application/octet-stream")).toBe("datei");
    expect(withExtension("datei", null)).toBe("datei");
  });
});
