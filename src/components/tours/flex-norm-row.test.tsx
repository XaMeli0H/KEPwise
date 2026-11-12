import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messages } from "@/lib/i18n/messages";

const actions = vi.hoisted(() => ({ saveFlexNorm: vi.fn() }));
const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("@/lib/actions/scheduling", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: nav.refresh, push: vi.fn() }) }));

import { FlexNormRow } from "./flex-norm-row";

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  actions.saveFlexNorm.mockResolvedValue({ ok: true, saved: true });
});

const show = (norm: number | null, canEdit: boolean, unreadable = false) =>
  render(
    <I18nProvider locale="ru" messages={messages.ru}>
      <FlexNormRow norm={norm} locationName="Depot Nord" canEdit={canEdit} unreadable={unreadable} />
    </I18nProvider>,
  );

describe("FlexNormRow — норма для курьеров без тура", () => {
  it("пришли по ссылке из находки (#flex-norm-row) — строка прокручивается в поле зрения; без якоря — нет", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    window.history.replaceState(null, "", "/daily/tours");
    show(200, true);
    await new Promise((r) => setTimeout(r, 450));
    expect(scroll).not.toHaveBeenCalled();
    cleanup();
    window.history.replaceState(null, "", "/daily/tours#flex-norm-row");
    const { container } = show(200, true);
    await waitFor(() => expect(scroll).toHaveBeenCalled());
    expect(container.querySelector("#flex-norm-row")).not.toBeNull();
    window.history.replaceState(null, "", "/daily/tours");
  });
  it("заголовок и подсказка с локацией", () => {
    const { container } = show(200, false);
    expect(container.textContent).toContain("Курьеры без тура (FLEX)");
    expect(container.textContent).toContain("Локация: Depot Nord");
  });
  it("правка: подсказка говорит, что сохранение пересчитает пробег за два месяца", () => {
    expect(show(200, true).container.textContent).toContain("Сохранение пересчитает замечания о пробеге за текущий и прошлый месяц; закрытый месяц не меняется.");
  });
  it("просмотр и нечитаемая норма — без фразы о пересчёте", () => {
    expect(show(200, false).container.textContent).not.toContain("пересчитает");
    cleanup();
    expect(show(null, true, true).container.textContent).not.toContain("пересчитает");
  });
  it("просмотр: число без поля и без кнопок", () => {
    const { container } = show(200, false);
    expect(container.textContent).toContain("Норма, км: 200");
    expect(container.textContent).not.toContain("200 км");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });
  it("просмотр без нормы: «не задана», а не пустота", () => {
    expect(show(null, false).container.textContent).toContain("Норма, км: не задана");
  });
  it("правка: две кнопки — сохранить и убрать, ни архива, ни переименования", () => {
    show(200, true);
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Сохранить", "Убрать норму"]);
    expect(screen.getByRole("button", { name: "Сохранить" })).toBeDisabled();
  });
  it("правка без нормы: пустое поле с подсказкой «не задана»", () => {
    show(null, true);
    const input = screen.getByRole("textbox") as HTMLInputElement;
    expect(input.value).toBe("");
    expect(input.placeholder).toBe("не задана");
  });
  it("без нормы кнопки «Убрать норму» нет", () => {
    show(null, true);
    expect(screen.queryByRole("button", { name: "Убрать норму" })).toBeNull();
  });
  it("«Сохранить» неактивна, пока в поле то же число, что сохранено", () => {
    show(200, true);
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "210" } });
    expect(screen.getByRole("button", { name: "Сохранить" })).toBeEnabled();
    fireEvent.change(input, { target: { value: "200" } });
    expect(screen.getByRole("button", { name: "Сохранить" })).toBeDisabled();
  });
  it("сохранение уходит числом из поля, говорит «Норма сохранена» и обновляет страницу", async () => {
    show(null, true);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "180" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Норма сохранена"));
    expect(actions.saveFlexNorm).toHaveBeenCalledWith({ kmNorm: "180" });
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });
  it("единица пишется один раз и в правке; новый ввод гасит «Норма сохранена»; уходит обрезанный текст", async () => {
    const { container } = show(null, true);
    expect(container.textContent?.match(/км/g)?.length).toBeLessThanOrEqual(2); // подпись «Норма, км» и «…2000 км» в подсказке нет
    expect(container.querySelectorAll("label + input + span")).toHaveLength(0);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: " 180 " } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(screen.getByRole("status")).toBeTruthy());
    expect(actions.saveFlexNorm).toHaveBeenCalledWith({ kmNorm: "180" });
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "190" } });
    expect(screen.queryByRole("status")).toBeNull();
  });
  it("двойное нажатие не шлёт запрос дважды", async () => {
    let release: (v: unknown) => void = () => {};
    actions.saveFlexNorm.mockReturnValue(new Promise((r) => (release = r)));
    show(null, true);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "180" } });
    const save = screen.getByRole("button", { name: "Сохранить" });
    fireEvent.click(save);
    fireEvent.click(save);
    expect(actions.saveFlexNorm).toHaveBeenCalledTimes(1);
    release({ ok: true, saved: true });
    await waitFor(() => expect(screen.getByRole("status")).toBeTruthy());
  });
  it("«Убрать норму» сохраняет пустую норму", async () => {
    show(200, true);
    fireEvent.click(screen.getByRole("button", { name: "Убрать норму" }));
    await waitFor(() => expect(actions.saveFlexNorm).toHaveBeenCalledWith({ clear: true }));
  });
  it("отказ: причина словами, набранный текст остаётся, страница не обновляется", async () => {
    actions.saveFlexNorm.mockResolvedValue({ ok: false, error: "tourNormBad" });
    show(null, true);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "5000" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Проверь норму: целое число от 1 до 2000 км"));
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("5000");
    expect(nav.refresh).not.toHaveBeenCalled();
  });
  it("отказ в правах читается словами, не «Ошибкой»", async () => {
    actions.saveFlexNorm.mockResolvedValue({ ok: false, error: "Forbidden" });
    show(null, true);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "150" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(messages.ru.errNoRightsHere));
    expect(screen.getByRole("alert").textContent).not.toBe(messages.ru.error);
  });
  it("исключение сервера показывается кодом из digest", async () => {
    actions.saveFlexNorm.mockRejectedValue(Object.assign(new Error("x"), { digest: "subscription_read_only" }));
    show(null, true);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "150" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(messages.ru.billingReadOnlyBanner));
  });
  it("норма не прочиталась: нейтральная строка, ни поля, ни «не задана»", () => {
    const { container } = show(null, true, true);
    expect(container.textContent).toContain("Не удалось прочитать норму — обнови страницу");
    expect(container.textContent).not.toContain("не задана");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });
});
