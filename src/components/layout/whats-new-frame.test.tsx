// «Что нового» закрывается с первого нажатия (12.10): окно — серверное, и до ответа
// действия (запись + перерисовка всей оболочки, на облаке больше секунды) оно стояло на
// месте без единого признака, что нажатие принято, — люди жали «Понятно» два-три раза.
// Рамка прячет окно сразу по отправке формы и снимает `inert` с оболочки, не дожидаясь сервера.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { WhatsNewFrame } from "./whats-new-frame";

afterEach(() => {
  cleanup();
  document.querySelector(".app-root")?.remove();
});

function setup() {
  const root = document.createElement("div");
  root.className = "app-root";
  document.body.appendChild(root);
  render(
    <WhatsNewFrame>
      <form onSubmit={(e) => e.preventDefault()}>
        <button type="submit">ok</button>
      </form>
    </WhatsNewFrame>,
  );
  return root;
}

describe("WhatsNewFrame", () => {
  it("пока окно открыто, оболочка под ним недоступна", () => {
    const root = setup();
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(root.hasAttribute("inert")).toBe(true);
  });

  it("отправка формы прячет окно сразу и возвращает оболочку", () => {
    const root = setup();
    fireEvent.submit(screen.getByRole("button", { name: "ok" }).closest("form")!);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(root.hasAttribute("inert")).toBe(false);
    // Форма остаётся в дереве: её действие ещё выполняется.
    expect(screen.getByText("ok")).toBeTruthy();
  });
});
