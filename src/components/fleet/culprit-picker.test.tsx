// Виновник в акте повреждения — поиск по сотрудникам, а не длинный список (владелец 16.10).
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { CulpritPicker } from "./culprit-picker";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";

const de = messagesFor("de");
const drivers = [
  { id: "e1", full_name: "Anna Becker", employee_code: "101" },
  { id: "e2", full_name: "Ivan Kulaksyz", employee_code: "202" },
  { id: "e3", full_name: "Olga Petrova", employee_code: null },
];

// Что форма отправит: последнее значение, которое отдал выбор (до изменений — начальное).
let last = "";
function Harness({ initial = "" }: { initial?: string }) {
  const [v, setV] = useState(initial);
  return (
    <CulpritPicker
      drivers={drivers}
      value={v}
      onChange={(id) => {
        last = id;
        setV(id);
      }}
    />
  );
}

function mount(initial?: string) {
  last = initial ?? "";
  render(
    <I18nProvider locale="de" messages={de}>
      <Harness initial={initial} />
    </I18nProvider>,
  );
  return screen.getByPlaceholderText(de.rptEmployeeSearch) as HTMLInputElement;
}

afterEach(cleanup);

describe("CulpritPicker", () => {
  it("пустое поле — «виновник не установлен», значение пустое", () => {
    mount();
    expect(screen.getByText(de.dmgCulpritUnknown)).toBeTruthy();
    expect(last).toBe("");
  });

  it("фильтрует по имени и выбирает сотрудника", () => {
    const input = mount();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "kula" } });
    expect(screen.queryByText("Anna Becker")).toBeNull();
    fireEvent.click(screen.getByText("Ivan Kulaksyz"));
    expect(last).toBe("e2");
    expect(input.value).toBe("Ivan Kulaksyz");
    expect(screen.queryByText(de.dmgCulpritUnknown)).toBeNull();
  });

  it("находит по табельному номеру", () => {
    const input = mount();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "101" } });
    fireEvent.click(screen.getByText("Anna Becker"));
    expect(last).toBe("e1");
  });

  it("подставленный водитель виден сразу; стёр текст — виновник снова не установлен", () => {
    const input = mount("e2");
    expect(input.value).toBe("Ivan Kulaksyz");
    fireEvent.change(input, { target: { value: "" } });
    expect(last).toBe("");
    expect(screen.getByText(de.dmgCulpritUnknown)).toBeTruthy();
  });
});
