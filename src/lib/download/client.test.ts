import { afterEach, describe, expect, it, vi } from "vitest";
import { dismissDownload, downloadFile, fileNameFromDisposition, getDownloadState } from "./client";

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
