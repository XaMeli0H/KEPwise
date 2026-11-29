// ScanLink: ПК — как было (PDF скачивается, фото в просмотрщике на месте);
// телефон и приложение — оба в просмотр внутри страницы.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ wants: false, downloadFile: vi.fn(), openFile: vi.fn() }));
vi.mock("@/lib/viewer/where", () => ({ wantsInPageViewer: () => m.wants }));
vi.mock("@/lib/download/client", () => ({ downloadFile: m.downloadFile, openFile: m.openFile }));
vi.mock("@/components/ui/photo-viewer", () => ({ PhotoViewer: () => <div data-testid="photo-viewer" /> }));

import { ScanLink } from "./scan-link";

beforeEach(() => {
  m.downloadFile.mockReset().mockResolvedValue(true);
  m.openFile.mockReset().mockResolvedValue(true);
});
afterEach(cleanup);

describe("ScanLink", () => {
  it("ПК, PDF — скачивание", () => {
    m.wants = false;
    render(<ScanLink url="https://s/x.pdf" pdf name="scan-1.pdf">Скан</ScanLink>);
    fireEvent.click(screen.getByText("Скан"));
    expect(m.downloadFile).toHaveBeenCalledWith("https://s/x.pdf", { name: "scan-1.pdf" });
    expect(m.openFile).not.toHaveBeenCalled();
  });

  it("ПК, фото — просмотрщик на месте", () => {
    m.wants = false;
    render(<ScanLink url="https://s/x.jpg" pdf={false} name="scan-1.pdf">Скан</ScanLink>);
    fireEvent.click(screen.getByText("Скан"));
    expect(screen.getByTestId("photo-viewer")).toBeInTheDocument();
    expect(m.openFile).not.toHaveBeenCalled();
  });

  it("телефон, PDF — openFile", () => {
    m.wants = true;
    render(<ScanLink url="https://s/x.pdf" pdf name="scan-1.pdf">Скан</ScanLink>);
    fireEvent.click(screen.getByText("Скан"));
    expect(m.openFile).toHaveBeenCalledWith("https://s/x.pdf", { name: "scan-1.pdf" });
    expect(m.downloadFile).not.toHaveBeenCalled();
  });

  it("телефон, фото — openFile, своего просмотрщика нет", () => {
    m.wants = true;
    render(<ScanLink url="https://s/x.jpg" pdf={false} name="scan-1.pdf">Скан</ScanLink>);
    fireEvent.click(screen.getByText("Скан"));
    expect(m.openFile).toHaveBeenCalledWith("https://s/x.jpg", { name: "scan-1.pdf" });
    expect(screen.queryByTestId("photo-viewer")).toBeNull();
  });
});
