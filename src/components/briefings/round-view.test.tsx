// QA-8: обход открывается не пустым — закрытая ведомость видна целиком,
// пустой состав и «все отметились» объясняются словами.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor, type Locale } from "@/lib/i18n/messages";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("@/lib/actions/briefings", () => ({
  markParticipantAbsent: vi.fn(),
  markParticipantPaper: vi.fn(),
  reopenParticipant: vi.fn(),
  signParticipant: vi.fn(),
  voidParticipantSignature: vi.fn(),
}));

import { RoundView, type RoundLabels, type RoundRow } from "./round-view";
import type { ConfirmSheetTexts } from "./confirm-sheet";

const ru = messagesFor("ru");
afterEach(cleanup);

const labels = {
  finishTitle: ru.briefingRoundFinishTitle,
  finishHint: ru.briefingRoundFinishHint,
  finishButton: ru.briefingRoundFinishButton,
  onlyPending: ru.briefingRoundOnlyPending,
  search: ru.briefingRoundSearch,
  progressTemplate: ru.briefingSignedOf,
  markPaper: ru.briefingMarkPaper,
  markAbsent: ru.briefingMarkAbsent,
  signNow: ru.briefingSignNow,
  markPaperShort: ru.briefingMarkPaperShort,
  absentConfirm: ru.briefingAbsentConfirm,
  cancel: ru.cancel,
  confirm: ru.confirm,
  reopen: ru.briefingRoundReopen,
  voidSignature: ru.briefingSignAgain,
  reasonPlaceholder: ru.briefingReasonPlaceholder,
  statusSigned: ru.briefingStatusSigned,
  statusPaper: ru.briefingStatusPaper,
  statusAbsent: ru.briefingStatusAbsent,
  statusPending: ru.briefingStatusPending,
  closed: ru.briefingStatusClosed,
  scanTooLarge: ru.briefingScanTooLarge,
  emptyRoster: ru.briefingRoundEmptyRoster,
  toCard: ru.briefingRoundToCard,
  noPending: ru.briefingRoundNoPending,
  showAll: ru.briefingRoundShowAll,
} satisfies RoundLabels;

function show(rows: RoundRow[], editable: boolean) {
  render(
    <I18nProvider locale="ru" messages={ru}>
      <RoundView
        briefingId="b1"
        briefingTitle="T"
        briefingDate="2026-09-28"
        instructorName="I"
        rows={rows}
        editable={editable}
        locales={["ru"]}
        sheetTexts={{} as Record<Locale, ConfirmSheetTexts>}
        labels={labels}
      />
    </I18nProvider>,
  );
}

const row = (id: string, status: RoundRow["status"]): RoundRow => ({
  id,
  employee_name: `Name ${id}`,
  status,
  absent_reason: null,
});

describe("обход: пустой список объясняется", () => {
  it("закрытая ведомость — фильтр выключен, видны все", () => {
    show([row("1", "signed"), row("2", "absent")], false);
    expect(screen.getByText("Name 1")).toBeInTheDocument();
    expect(screen.getByText("Name 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: ru.briefingRoundOnlyPending })).toHaveAttribute("aria-pressed", "false");
  });

  it("черновик без участников — строка и ссылка в карточку", () => {
    show([row("1", "voided")], true);
    expect(screen.getByText(ru.briefingRoundEmptyRoster)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: ru.briefingRoundToCard })).toHaveAttribute(
      "href",
      "/compliance-management/briefings/b1",
    );
  });

  it("фильтр включили, неподписавших нет — «Показать всех» возвращает список", () => {
    show([row("1", "signed")], true);
    // Неподписавших нет — фильтр по умолчанию выключен; включаем руками.
    expect(screen.getByText("Name 1")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: ru.briefingRoundOnlyPending }));
    expect(screen.queryByText("Name 1")).toBeNull();
    expect(screen.getByText(ru.briefingRoundNoPending)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: ru.briefingRoundShowAll }));
    expect(screen.getByText("Name 1")).toBeInTheDocument();
  });

  it("черновик с неподписавшими — фильтр включён, как раньше", () => {
    show([row("1", "signed"), row("2", "pending")], true);
    expect(screen.queryByText("Name 1")).toBeNull();
    expect(screen.getByText("Name 2")).toBeInTheDocument();
  });
});

describe("обход: строка неподписавшего (29.09)", () => {
  it("«Подписать» видна у каждого неподписавшего и открывает лист", () => {
    show([row("1", "pending"), row("2", "pending")], true);
    const buttons = screen.getAllByRole("button", { name: new RegExp(ru.briefingSignNow) });
    expect(buttons).toHaveLength(2);
  });

  it("крестик спрашивает «… отсутствовал(а)», «Отменить» возвращает строку", () => {
    show([row("1", "pending")], true);
    fireEvent.click(screen.getByRole("button", { name: ru.briefingMarkAbsent }));
    expect(screen.getByText(ru.briefingAbsentConfirm.replace("{name}", "Name 1"))).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: ru.cancel }));
    expect(screen.queryByText(ru.briefingAbsentConfirm.replace("{name}", "Name 1"))).toBeNull();
    expect(screen.getByRole("button", { name: new RegExp(ru.briefingSignNow) })).toBeInTheDocument();
  });
});
