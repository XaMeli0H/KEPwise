// @vitest-environment jsdom
// Своё поле даты: подсказка — на языке приложения, а не браузера; наружу — прежняя ISO.
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import type { Locale } from "@/lib/i18n/locales";
import { DateField } from "./date-field";
import { Input } from "./input";

const wrap = (node: React.ReactNode, locale: Locale = "de") =>
  render(<I18nProvider locale={locale} messages={messagesFor(locale)}>{node}</I18nProvider>);
const text = () => screen.getByRole("textbox") as HTMLInputElement;
const native = (c: HTMLElement) => c.querySelector('input[type="date"]') as HTMLInputElement;

describe("DateField", () => {
  it("подсказка формата — по языку приложения: кириллица только в русском", () => {
    const de = wrap(<DateField name="d" />, "de");
    expect(text().placeholder).toBe("TT.MM.JJJJ");
    de.unmount();
    for (const locale of ["ro", "en", "tr", "pl"] as Locale[]) {
      const r = wrap(<DateField name="d" />, locale);
      expect(text().placeholder).not.toMatch(/[А-Яа-я]/);
      r.unmount();
    }
    wrap(<DateField name="d" />, "ru");
    expect(text().placeholder).toBe("ДД.ММ.ГГГГ");
  });

  it("набор цифр → в форму уходит ISO под прежним именем, onChange получает ISO", () => {
    const onChange = vi.fn();
    const { container } = wrap(<form><DateField name="issued_on" onChange={(e) => onChange(e.target.value)} /></form>);
    fireEvent.change(text(), { target: { value: "05102026" } });
    expect(text().value).toBe("05.10.2026");
    expect(native(container).value).toBe("2026-10-05");
    expect(new FormData(container.querySelector("form")!).get("issued_on")).toBe("2026-10-05");
    expect(onChange).toHaveBeenLastCalledWith("2026-10-05");
  });

  it("недописанная дата наружу не уходит: значение остаётся прежним, отправку формы держит причина", () => {
    const onChange = vi.fn();
    const { container } = wrap(<DateField name="d" defaultValue="2026-10-05" onChange={(e) => onChange(e.target.value)} />);
    expect(text().value).toBe("05.10.2026");
    // Правка одной цифры проходит через неполный текст — «пусто» посреди набора стирало бы
    // сохранённую дату там, где форма пишет в базу прямо в onChange (штраф, ДТП).
    fireEvent.change(text(), { target: { value: "05.10.202" } });
    expect(text().value).toBe("05.10.202");
    expect(native(container).value).toBe("2026-10-05");
    expect(onChange).not.toHaveBeenCalled();
    expect(text().validity.customError).toBe(true);
    expect(text().validationMessage).toBe(messagesFor("de").errDateInvalid);
    fireEvent.change(text(), { target: { value: "05.10.2027" } });
    expect(onChange).toHaveBeenLastCalledWith("2027-10-05");
  });

  it("ушёл из поля с недописанной датой — возвращается прежняя, а не остаётся текст-огрызок", () => {
    const { container } = wrap(<DateField name="d" defaultValue="2026-10-05" />);
    fireEvent.change(text(), { target: { value: "20.10.26" } });
    fireEvent.blur(text());
    expect(text().value).toBe("05.10.2026");
    expect(native(container).value).toBe("2026-10-05");
    expect(text().validity.valid).toBe(true);
  });

  it("стёр дату целиком — это явная очистка: наружу уходит пусто", () => {
    const onChange = vi.fn();
    const { container } = wrap(<DateField name="d" defaultValue="2026-10-05" onChange={(e) => onChange(e.target.value)} />);
    fireEvent.change(text(), { target: { value: "" } });
    expect(native(container).value).toBe("");
    expect(onChange).toHaveBeenLastCalledWith("");
    fireEvent.blur(text());
    expect(text().value).toBe("");
  });

  it("раньше min и позже max — отказ со своей причиной на языке приложения", () => {
    wrap(<DateField name="d" min="2026-10-05" max="2026-10-11" />);
    fireEvent.change(text(), { target: { value: "04.10.2026" } });
    expect(text().validationMessage).toBe("Frühestens 05.10.2026.");
    fireEvent.change(text(), { target: { value: "12.10.2026" } });
    expect(text().validationMessage).toBe("Spätestens 11.10.2026.");
    fireEvent.change(text(), { target: { value: "10.10.2026" } });
    expect(text().validity.valid).toBe(true);
  });

  it("управляемое: значение сменили снаружи — текст следует; календарь тоже пишет в текст", () => {
    function Host() {
      const [v, setV] = useState("2026-10-05");
      return (<><DateField value={v} onChange={(e) => setV(e.target.value)} /><button onClick={() => setV("")}>x</button></>);
    }
    const { container } = wrap(<Host />);
    expect(text().value).toBe("05.10.2026");
    fireEvent.change(native(container), { target: { value: "2026-11-01" } });
    expect(text().value).toBe("01.11.2026");
    fireEvent.click(screen.getByText("x"));
    expect(text().value).toBe("");
  });

  it("сброс формы возвращает исходную дату и в текст", async () => {
    const { container } = wrap(<form><DateField name="d" defaultValue="2026-10-05" /></form>);
    fireEvent.change(text(), { target: { value: "01.11.2026" } });
    container.querySelector("form")!.reset();
    await vi.waitFor(() => expect(text().value).toBe("05.10.2026"));
  });

  it("иконка открывает свой календарь (15.10): день касанием — ISO в форму, календарь закрыт", () => {
    const onChange = vi.fn();
    const { container } = wrap(<form><DateField name="d" defaultValue="2026-10-05" onChange={(e) => onChange(e.target.value)} /></form>);
    fireEvent.click(screen.getByRole("button", { name: "Kalender öffnen" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("Oktober 2026");
    fireEvent.click(screen.getByRole("button", { name: "20.10.2026" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(text().value).toBe("20.10.2026");
    expect(native(container).value).toBe("2026-10-20");
    expect(onChange).toHaveBeenLastCalledWith("2026-10-20");
  });

  it("пара «с–по»: календарь «по» видит дату «с» — ищет строго по name, не по id видимого поля", () => {
    wrap(
      <form>
        <Input id="starts_on" name="starts_on" type="date" defaultValue="2026-10-20" range={{ with: "ends_on", role: "start" }} />
        <Input id="ends_on" name="ends_on" type="date" range={{ with: "starts_on", role: "end" }} />
      </form>,
    );
    fireEvent.click(screen.getAllByRole("button", { name: "Kalender öffnen" })[1]);
    expect(screen.getByRole("button", { name: "20.10.2026" }).className).toContain("bg-accent");
  });

  it("дни вне min/max недоступны; «Löschen» только у необязательного поля", () => {
    wrap(<DateField name="d" defaultValue="2026-10-10" min="2026-10-05" max="2026-10-25" />);
    fireEvent.click(screen.getByRole("button", { name: "Kalender öffnen" }));
    expect((screen.getByRole("button", { name: "04.10.2026" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "26.10.2026" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Löschen" }));
    expect(text().value).toBe("");
  });

  it("выбор года и месяца: дата рождения без листания по месяцу", () => {
    wrap(<DateField name="d" defaultValue="2026-10-10" />);
    fireEvent.click(screen.getByRole("button", { name: "Kalender öffnen" }));
    fireEvent.click(screen.getByRole("button", { name: "Monat und Jahr wählen" }));
    fireEvent.click(screen.getByRole("button", { name: "Frühere Jahre" }));
    fireEvent.click(screen.getByRole("button", { name: "2005" }));
    fireEvent.click(screen.getByRole("button", { name: "Nov" }));
    fireEvent.click(screen.getByRole("button", { name: "01.11.2005" }));
    expect(text().value).toBe("01.11.2005");
  });

  it("общий Input с type=date — то же поле; подпись ведёт к видимому тексту, required на нём", () => {
    const { container } = wrap(<><label htmlFor="x">Gültig bis</label><Input id="x" name="expires_on" type="date" required /></>);
    expect(screen.getByLabelText("Gültig bis")).toBe(text());
    expect(text().required).toBe(true);
    expect(native(container).required).toBe(false);
    expect(native(container).name).toBe("expires_on");
  });
});
