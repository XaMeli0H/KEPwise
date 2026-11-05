// Блок «Цифровой Fahrzeugschein» карточки сотрудника (спек §6.3, ревью ветки 283):
// сбой чтения — «Не удалось загрузить», а не «копий нет»; копия машины другой локации
// (машину перевезли, человек остался) — без «Отозвать» и с подсказкой переключиться.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import type { EmployeeDfzCopy } from "@/lib/dfz/read-server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => {}, refresh: () => {} }) }));
vi.mock("@/lib/actions/dfz", () => ({
  issueDfzCopy: vi.fn(),
  confirmDfzCopy: vi.fn(),
  markDfzLinkResent: vi.fn(),
  revokeDfzCopy: vi.fn(),
  waiveDfzCopy: vi.fn(),
  voidDfzEvent: vi.fn(),
  markDfzQrIssued: vi.fn(),
  markDfzActivated: vi.fn(),
  markDfzQrDiscarded: vi.fn(),
  markDfzInvalidated: vi.fn(),
  updateDfzHolderNote: vi.fn(),
}));

const { EmployeeDfzBlock } = await import("./employee-dfz-block");
const ru = messagesFor("ru");

const copy = (vehicleId: string, organizationId: string): EmployeeDfzCopy => ({
  employeeId: "emp1",
  status: "confirmed",
  since: "2026-11-02",
  linkSent: false,
  reliefUntil: null,
  issuedEventId: "e1",
  vehicleId,
  plate: `B-${vehicleId}`,
  organizationId,
});

function show(copies: EmployeeDfzCopy[] | null) {
  return render(
    <I18nProvider locale="ru" messages={ru}>
      <EmployeeDfzBlock
        copies={copies}
        orgId="org"
        employeeId="emp1"
        locale="ru"
        timezone="Europe/Berlin"
        today="2026-11-05"
        employedUntil={null}
        archived={false}
        canRevoke
      />
    </I18nProvider>,
  );
}

afterEach(cleanup);

describe("EmployeeDfzBlock", () => {
  it("сбой чтения — «Не удалось загрузить», не «копий нет»", () => {
    show(null);
    expect(screen.getByText(ru.dfzLoadFailed)).toBeTruthy();
    expect(screen.queryByText(ru.empDfzNone)).toBeNull();
  });
  it("копия машины другой локации — без «Отозвать», с подсказкой", () => {
    show([copy("v1", "org"), copy("v2", "depot2")]);
    expect(screen.getAllByRole("button", { name: ru.dfzBtnRevoke })).toHaveLength(1);
    expect(screen.getByText(ru.dfzListOtherOrgHint)).toBeTruthy();
  });
  it("все копии своей локации — подсказки нет", () => {
    show([copy("v1", "org")]);
    expect(screen.queryByText(ru.dfzListOtherOrgHint)).toBeNull();
  });
});
