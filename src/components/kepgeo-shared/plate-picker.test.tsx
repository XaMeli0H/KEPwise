// Выбор госномера трекера (27.09): на iPhone <datalist> почти не виден, поэтому
// подсказки — кнопки под полем. Проверяем: видны, фильтруются вводом, касание
// заполняет поле и подсвечивает кнопку, «Ещё N» раскрывает остальные, номер не
// из автопарка получает мягкую пометку, а ввод руками не запрещён.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor, tFormat } from "@/lib/i18n/messages";
import { PlatePicker } from "./plate-picker";

const ru = messagesFor("ru");

function Harness({ suggestions, fleet, initial = "" }: { suggestions: string[]; fleet: string[] | null; initial?: string }) {
  const [v, setV] = useState(initial);
  return (
    <I18nProvider locale="ru" messages={ru}>
      <PlatePicker label="Госномер" value={v} onChange={setV} suggestions={suggestions} fleetPlates={fleet} inputClassName="" />
    </I18nProvider>
  );
}

afterEach(cleanup);

const chips = () => screen.queryAllByRole("button", { pressed: false }).concat(screen.queryAllByRole("button", { pressed: true }));
const input = () => screen.getByLabelText("Госномер") as HTMLInputElement;

describe("PlatePicker", () => {
  it("подсказки видны кнопками; касание заполняет поле и подсвечивает кнопку", () => {
    render(<Harness suggestions={["B-KW 1", "B-KW 2"]} fleet={["B-KW 1", "B-KW 2", "B-KW 3"]} />);
    expect(screen.getByRole("group", { name: ru.kgPlatePickLabel })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "B-KW 2" }));
    expect(input().value).toBe("B-KW 2");
    expect(screen.getByRole("button", { name: "B-KW 2" })).toHaveAttribute("aria-pressed", "true");
    // Выбранный номер не прячет остальные: передумать — одно касание.
    expect(screen.getByRole("button", { name: "B-KW 1" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByText(ru.kgPlatePickNotInFleet)).toBeNull();
  });

  it("ввод фильтрует подсказки без учёта регистра, пробелов и дефисов", () => {
    render(<Harness suggestions={["B-KW 12", "HH-AB 34"]} fleet={null} />);
    fireEvent.change(input(), { target: { value: "hh ab" } });
    expect(screen.queryByRole("button", { name: "B-KW 12" })).toBeNull();
    expect(screen.getByRole("button", { name: "HH-AB 34" })).toBeInTheDocument();
  });

  it("больше восьми — «Ещё N» раскрывает остальные", () => {
    const many = Array.from({ length: 11 }, (_, i) => `B-KW ${100 + i}`);
    render(<Harness suggestions={many} fleet={many} />);
    expect(chips().filter((b) => b.textContent?.startsWith("B-KW"))).toHaveLength(8);
    fireEvent.click(screen.getByRole("button", { name: tFormat("ru", "kgPlatePickMore", { n: 3 }) }));
    expect(chips().filter((b) => b.textContent?.startsWith("B-KW"))).toHaveLength(11);
    expect(screen.getByRole("button", { name: ru.kgPlatePickLess })).toBeInTheDocument();
  });

  it("номер не из автопарка — мягкая пометка, поле не блокируется", () => {
    render(<Harness suggestions={[]} fleet={["B-KW 1"]} />);
    fireEvent.change(input(), { target: { value: "M-XX 77" } });
    expect(screen.getByText(ru.kgPlatePickNotInFleet)).toBeInTheDocument();
    expect(input().value).toBe("M-XX 77");
    fireEvent.change(input(), { target: { value: "b kw 1" } });
    expect(screen.queryByText(ru.kgPlatePickNotInFleet)).toBeNull();
  });

  it("фирма неизвестна (null) — пометки нет; пустой список подсказок — нет и группы", () => {
    render(<Harness suggestions={[]} fleet={null} initial="M-XX 77" />);
    expect(screen.queryByText(ru.kgPlatePickNotInFleet)).toBeNull();
    expect(screen.queryByRole("group")).toBeNull();
  });
});

describe("PlatePicker: правка номера", () => {
  it("поле открыто с текущим номером — подсказки не отфильтрованы им", () => {
    render(<Harness suggestions={["B-KW 1", "B-KW 2"]} fleet={["B-KW 1", "B-KW 2", "X-Y 9"]} initial="X-Y 9" />);
    expect(screen.getByRole("button", { name: "B-KW 1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "B-KW 2" })).toBeInTheDocument();
  });
});
