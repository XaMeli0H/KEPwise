// @vitest-environment jsdom
// Месяц двумя списками: наполовину выбранное не уходит наружу как «пусто».
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import { MonthField } from "./month-field";

const wrap = (node: React.ReactNode) => render(<I18nProvider locale="de" messages={messagesFor("de")}>{node}</I18nProvider>);

describe("MonthField", () => {
  it("сохранённый месяц показан; названия месяцев — на языке приложения", () => {
    wrap(<MonthField value="2026-03" onChange={() => {}} aria-label="Start" />);
    const [month, year] = screen.getAllByRole("combobox") as HTMLSelectElement[];
    expect(month.value).toBe("03");
    expect(year.value).toBe("2026");
    expect(month.selectedOptions[0].textContent).toBe("März");
  });

  it("сняли только год — значение остаётся прежним, пустой список подсвечен; оба «—» — пусто", () => {
    const onChange = vi.fn();
    wrap(<MonthField value="2026-03" onChange={onChange} aria-label="Start" />);
    const [month, year] = screen.getAllByRole("combobox") as HTMLSelectElement[];
    fireEvent.change(year, { target: { value: "" } });
    expect(onChange).not.toHaveBeenCalled();
    expect(year).toHaveAttribute("aria-invalid", "true");
    fireEvent.change(month, { target: { value: "" } });
    expect(onChange).toHaveBeenLastCalledWith("");
  });

  it("выбрали оба — уходит «ГГГГ-ММ»", () => {
    const onChange = vi.fn();
    wrap(<MonthField value="" onChange={onChange} aria-label="Start" />);
    const [month, year] = screen.getAllByRole("combobox") as HTMLSelectElement[];
    fireEvent.change(month, { target: { value: "05" } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(year, { target: { value: year.options[1].value } });
    expect(onChange).toHaveBeenLastCalledWith(`${year.options[1].value}-05`);
  });
});
