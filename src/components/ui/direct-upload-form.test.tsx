// Форма с прямой загрузкой: файл не уходит в server action (лимит тела 2 МБ),
// большой PDF отбивается на месте, запись получает только путь, а отказ записи
// убирает только что загруженный файл.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";

const uploads: { path: string; type: string; size: number }[] = [];
const discarded: unknown[] = [];

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    storage: {
      from: () => ({
        upload: async (path: string, body: Blob, opts: { contentType: string }) => {
          uploads.push({ path, type: opts.contentType, size: body.size });
          return { data: { path }, error: null };
        },
      }),
    },
  }),
}));
vi.mock("@/lib/fleet/photo-upload", () => ({
  compressImage: async () => new Blob(["jpeg"], { type: "image/jpeg" }),
}));
vi.mock("@/lib/actions/uploads", () => ({
  discardDirectUpload: async (input: unknown) => {
    discarded.push(input);
    return { ok: true };
  },
}));

import { DirectUploadForm } from "./direct-upload-form";

const ru = messagesFor("ru");
const ORG = "11111111-1111-1111-1111-111111111111";
const VEH = "22222222-2222-2222-2222-222222222222";
const MB = 1024 * 1024;

function bigFile(name: string, type: string, size: number): File {
  const f = new File(["x"], name, { type });
  Object.defineProperty(f, "size", { value: size });
  return f;
}

function renderForm(action: (fd: FormData) => Promise<unknown>) {
  render(
    <I18nProvider locale="ru" messages={ru}>
      <DirectUploadForm
        action={action}
        folder={`${ORG}/${VEH}/`}
        target="vehicle_document"
        entityId={VEH}
        fileId="file"
        fileLabel="Скан"
        fileHint={ru.docScanHint}
        submitLabel="Сохранить"
      >
        <input name="number" defaultValue="AB-123" />
      </DirectUploadForm>
    </I18nProvider>,
  );
  return screen.getByLabelText("Скан") as HTMLInputElement;
}

beforeEach(() => {
  uploads.length = 0;
  discarded.length = 0;
});
afterEach(cleanup);

describe("DirectUploadForm", () => {
  it("у поля файла нет name — сам файл в действие не попадёт", () => {
    const input = renderForm(async () => undefined);
    expect(input.getAttribute("name")).toBeNull();
    expect(screen.getByText(ru.docScanHint)).toBeInTheDocument();
  });

  it("PDF больше 15 МБ отбивается сразу при выборе, до загрузки", () => {
    const input = renderForm(async () => undefined);
    fireEvent.change(input, { target: { files: [bigFile("scan.pdf", "application/pdf", 16 * MB)] } });
    expect(screen.getByRole("alert")).toHaveTextContent(ru.errFileTooLarge);
    expect(uploads).toEqual([]);
  });

  it("PDF 6 МБ: грузится в папку машины, действию уходят путь и имя, но не файл", async () => {
    const action = vi.fn<(fd: FormData) => Promise<undefined>>(async () => undefined);
    const input = renderForm(action);
    fireEvent.change(input, { target: { files: [bigFile("Vertrag.pdf", "application/pdf", 6 * MB)] } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    expect(uploads).toHaveLength(1);
    expect(uploads[0].path.startsWith(`${ORG}/${VEH}/`)).toBe(true);
    expect(uploads[0].path.endsWith("-Vertrag.pdf")).toBe(true);
    expect(uploads[0].type).toBe("application/pdf");
    const fd = action.mock.calls[0][0];
    expect(fd.get("file_path")).toBe(uploads[0].path);
    expect(fd.get("file_name")).toBe("Vertrag.pdf");
    expect(fd.get("number")).toBe("AB-123");
    for (const [, value] of fd.entries()) expect(value).not.toBeInstanceOf(File);
    expect(discarded).toEqual([]);
  });

  it("фото уходит сжатым JPEG", async () => {
    const action = vi.fn(async () => undefined);
    const input = renderForm(action);
    fireEvent.change(input, { target: { files: [bigFile("IMG_0001.HEIC", "", 4 * MB)] } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(action).toHaveBeenCalled());
    expect(uploads[0].type).toBe("image/jpeg");
    expect(uploads[0].path.endsWith("-IMG_0001.jpg")).toBe(true);
  });

  it("запись отказала — загруженный файл убирается, причина видна", async () => {
    const action = vi.fn(async () => {
      throw new Error("errNoRightsHere");
    });
    const input = renderForm(action);
    fireEvent.change(input, { target: { files: [bigFile("scan.pdf", "application/pdf", MB)] } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(discarded).toHaveLength(1));
    expect(discarded[0]).toEqual({ target: "vehicle_document", entityId: VEH, path: uploads[0].path });
    expect(await screen.findByRole("alert")).toHaveTextContent(ru.errNoRightsHere);
  });
});
