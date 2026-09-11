// Тесты карточки истории занятости — на пустые состояния и права.
//
// Пишутся после того, как оба этих класса доехали до прода: пустой список
// «Договор…» выглядел поломкой, а лишний период было нечем убрать. Тест
// компонента ловит ровно их: что видно при нуле записей и что видно тому, у
// кого прав нет. См. docs/testing-system.md.

import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n/context";
import { messages } from "@/lib/i18n/messages";
import { EmploymentHistory, type PeriodView } from "./employment-history";

// Серверные действия в jsdom не грузятся ("use server" + next/cache), да и
// вызывать их тут нечего: проверяется разметка, а не запись.
vi.mock("@/lib/actions/employment", () => ({
  addEmploymentPeriod: vi.fn(),
  convertToContract: vi.fn(),
  deleteEmploymentPeriod: vi.fn(),
  endEmploymentPeriod: vi.fn(),
  setEmploymentPeriodDates: vi.fn(),
  setPeriodDocument: vi.fn(),
}));

const period = (over: Partial<PeriodView> = {}): PeriodView => ({
  id: "p1",
  kind: "internship",
  starts_on: "2026-09-01",
  ends_on: null,
  note: "",
  documentId: null,
  ...over,
});

function show(props: Partial<Parameters<typeof EmploymentHistory>[0]> = {}) {
  return render(
    <I18nProvider locale="ru" messages={messages.ru}>
      <EmploymentHistory
        employeeId="e1"
        periods={[]}
        documents={[]}
        canEdit
        timezone="Europe/Berlin"
        {...props}
      />
    </I18nProvider>,
  );
}

describe("История занятости: пусто", () => {
  it("без периодов говорит, что истории нет, а не показывает пустоту", () => {
    // Сотрудник приехал импортом — у него нет ничего. Пустой блок без текста
    // читается как поломка загрузки.
    show();
    expect(screen.getByText(messages.ru.employmentNoPeriods)).toBeInTheDocument();
  });

  it("без документов вместо пустого списка договоров стоит объяснение со ссылкой", () => {
    // Ровно тот случай, что нашёл клиент: человек открывал «Договор…» и не
    // находил ни одной строки. Документов у сотрудника просто нет.
    show({ periods: [period()] });
    const hint = screen.getByText(messages.ru.employmentNoDocuments);
    expect(hint).toBeInTheDocument();
    expect(hint.getAttribute("href")).toBe("/employees/e1?add=doc");
    expect(document.querySelector("select")).toBeNull();
  });

  it("с документами появляется выбор, а подсказки нет", () => {
    show({ periods: [period()], documents: [{ id: "d1", title: "Договор · 42" }] });
    expect(screen.getByRole("option", { name: "Договор · 42" })).toBeInTheDocument();
    expect(screen.queryByText(messages.ru.employmentNoDocuments)).toBeNull();
  });
});

describe("История занятости: права", () => {
  it("без права на изменение не предлагает ни одного действия", () => {
    // Кнопка, которая отобьётся гардом, — обещание, которого система не держит.
    show({ periods: [period()], canEdit: false });
    expect(screen.queryByText(messages.ru.employmentAddPeriod)).toBeNull();
    expect(screen.queryByRole("button", { name: messages.ru.employmentDeletePeriod })).toBeNull();
    expect(screen.queryByRole("button", { name: messages.ru.employmentEnd })).toBeNull();
  });

  it("с правом даёт убрать период — обратный путь есть у каждой записи", () => {
    show({ periods: [period()] });
    expect(screen.getByRole("button", { name: messages.ru.employmentDeletePeriod })).toBeInTheDocument();
  });
});

describe("История занятости: состояния периода", () => {
  it("открытую стажировку предлагает перевести на контракт", () => {
    show({ periods: [period()] });
    expect(screen.getByRole("button", { name: messages.ru.employmentToContract })).toBeInTheDocument();
  });

  it("закрытый период не предлагает ни закончить, ни перевести", () => {
    show({ periods: [period({ ends_on: "2026-09-14" })] });
    expect(screen.queryByRole("button", { name: messages.ru.employmentEnd })).toBeNull();
    expect(screen.queryByRole("button", { name: messages.ru.employmentToContract })).toBeNull();
  });

  it("стажировка кончилась, а контракта нет — это отдельное состояние, и о нём сказано", () => {
    // «Работает» и «решения нет» — разные вещи: человек ходит на работу без
    // оформления, и это должно быть видно, а не молчать.
    show({ periods: [period({ ends_on: "2026-09-14" })] });
    expect(screen.getByText(messages.ru.employmentUndecided)).toBeInTheDocument();
  });
});
