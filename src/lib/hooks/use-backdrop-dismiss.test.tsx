// Фон шторки закрывает её, только если нажатие и началось, и закончилось на фоне.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useBackdropDismiss } from "./use-backdrop-dismiss";

afterEach(cleanup);

function Sheet({ onClose }: { onClose: (() => void) | undefined }) {
  const backdrop = useBackdropDismiss(onClose);
  return (
    <div data-testid="backdrop" {...backdrop}>
      <div role="dialog">
        <input aria-label="qty" />
      </div>
    </div>
  );
}

describe("useBackdropDismiss", () => {
  it("тап по фону закрывает", () => {
    const onClose = vi.fn();
    render(<Sheet onClose={onClose} />);
    const bg = screen.getByTestId("backdrop");
    fireEvent.pointerDown(bg);
    fireEvent.click(bg);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("выделение начато в поле и отпущено на фоне — шторка остаётся", () => {
    const onClose = vi.fn();
    render(<Sheet onClose={onClose} />);
    fireEvent.pointerDown(screen.getByLabelText("qty"));
    // Браузер шлёт click общему предку — фону.
    fireEvent.click(screen.getByTestId("backdrop"));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("тап внутри шторки не закрывает", () => {
    const onClose = vi.fn();
    render(<Sheet onClose={onClose} />);
    const input = screen.getByLabelText("qty");
    fireEvent.pointerDown(input);
    fireEvent.click(input);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("без обработчика (идёт отправка) фон ничего не делает", () => {
    render(<Sheet onClose={undefined} />);
    const bg = screen.getByTestId("backdrop");
    fireEvent.pointerDown(bg);
    expect(() => fireEvent.click(bg)).not.toThrow();
  });
});
