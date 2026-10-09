// FileField (09.10): кнопка и подпись — из словаря, а не от браузера; имя выбранного
// файла видно сразу; свойства (accept, required, name) доезжают до настоящего input.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FileField } from "./file-field";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";

const de = messagesFor("de");

function view(props: Parameters<typeof FileField>[0] = {}) {
  return render(
    <I18nProvider locale="de" messages={de}>
      <FileField aria-label="Scan" {...props} />
    </I18nProvider>,
  );
}

afterEach(cleanup);

describe("FileField", () => {
  it("подписи на языке приложения, пока файла нет", () => {
    view();
    expect(screen.getByText(de.fileChoose)).toBeTruthy();
    expect(screen.getByText(de.fileNoneChosen)).toBeTruthy();
  });

  it("после выбора — имя файла, и onChange родителя вызван", () => {
    const onChange = vi.fn();
    view({ onChange, accept: "application/pdf", required: true, name: "doc" });
    const input = screen.getByLabelText("Scan") as HTMLInputElement;
    expect(input.type).toBe("file");
    expect(input.accept).toBe("application/pdf");
    expect(input.required).toBe(true);
    expect(input.name).toBe("doc");
    fireEvent.change(input, { target: { files: [new File(["x"], "AU-Bescheinigung.pdf")] } });
    expect(screen.getByText("AU-Bescheinigung.pdf")).toBeTruthy();
    expect(onChange).toHaveBeenCalledOnce();
  });

  it("несколько файлов — число, кнопка во множественном", () => {
    view({ multiple: true });
    expect(screen.getByText(de.filesChoose)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Scan"), {
      target: { files: [new File(["a"], "a.jpg"), new File(["b"], "b.jpg")] },
    });
    expect(screen.getByText(de.filesChosen.replace("{n}", "2"))).toBeTruthy();
  });
});
