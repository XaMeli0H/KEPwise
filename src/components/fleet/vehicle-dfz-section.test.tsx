// Блок «Digitaler Fahrzeugschein» карточки машины (спек §6.1): каждое состояние — словами,
// кнопки — только по праву на автопарк, на архивной машине «Оригинал удалён» остаётся,
// а «Выдать копию» — нет.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor, tFormat } from "@/lib/i18n/messages";
import { currentCopies } from "@/lib/dfz/copies";
import type { DfzEventKind, VehicleDfz, VehicleDfzEvent } from "@/types/database";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => {}, refresh: () => {} }) }));
vi.mock("@/lib/actions/dfz", () => ({
  markDfzQrIssued: vi.fn(),
  markDfzActivated: vi.fn(),
  markDfzQrDiscarded: vi.fn(),
  markDfzInvalidated: vi.fn(),
  issueDfzCopy: vi.fn(),
  confirmDfzCopy: vi.fn(),
  markDfzLinkResent: vi.fn(),
  revokeDfzCopy: vi.fn(),
  waiveDfzCopy: vi.fn(),
  voidDfzEvent: vi.fn(),
  updateDfzHolderNote: vi.fn(),
}));

const { VehicleDfzSection } = await import("./vehicle-dfz-section");
const ru = messagesFor("ru");
const TODAY = "2026-11-05";

let seq = 0;
function ev(kind: DfzEventKind, occurred_on: string, employee_id: string | null = null): VehicleDfzEvent {
  seq += 1;
  return {
    id: `e${seq}`, organization_id: "org", vehicle_id: "veh", kind, employee_id, occurred_on,
    link_sent: false, relief_until: null, handover_id: null, parent_event_id: null, note: "",
    source: "human", recorded_by: null, created_at: `2026-11-01T10:00:${String(seq).padStart(2, "0")}Z`,
    voided_at: null, voided_by: null, void_reason: null,
  };
}

function row(over: Partial<VehicleDfz>): VehicleDfz {
  return {
    vehicle_id: "veh", organization_id: "org", state: "none", qr_issued_on: null, activated_on: null,
    invalidated_on: null, holder_note: "", note: "", updated_at: "2026-11-01T00:00:00Z", updated_by: null,
    ...over,
  };
}

const people = {
  emp1: { name: "Ion Popescu", phone: "0176 1234567", nationality: "RO" },
  emp2: { name: "Anna Schmidt", phone: "", nationality: "DE" },
  emp3: { name: "Mehmet Yilmaz", phone: "+49 160 9876543", nationality: "TR" },
};

function show(o: {
  row: VehicleDfz | null;
  events?: VehicleDfzEvent[];
  canEditRight?: boolean;
  isArchived?: boolean;
  assigned?: keyof typeof people | null;
  holderDefault?: string;
}) {
  const events = o.events ?? [];
  const assigned = o.assigned ? { id: o.assigned, name: people[o.assigned].name } : null;
  const canEditRight = o.canEditRight ?? true;
  return render(
    <I18nProvider locale="ru" messages={ru}>
      <VehicleDfzSection
        orgId="org"
        vehicleId="veh"
        plate="KW-BL 21"
        dfz={{ row: o.row, events, copies: currentCopies(events), holderDefault: o.holderDefault ?? "" }}
        assignedEmployee={assigned}
        drivers={Object.entries(people).map(([id, p]) => ({ id, ...p }))}
        employeesById={people}
        today={TODAY}
        locale="ru"
        canEdit={canEditRight && !o.isArchived}
        canEditRight={canEditRight}
        isArchived={o.isArchived ?? false}
        open={false}
      />
    </I18nProvider>,
  );
}

afterEach(cleanup);

const button = (name: string) => screen.queryByRole("button", { name });

describe("VehicleDfzSection: состояния словами", () => {
  it("нет строки — «нет» с подсказкой и две кнопки", () => {
    show({ row: null });
    expect(screen.getByText(ru.dfzTitle)).toBeTruthy();
    expect(screen.getByText(ru.dfzNone)).toBeTruthy();
    expect(screen.getByText(ru.dfzNoneHint)).toBeTruthy();
    expect(button(ru.dfzBtnQrIssued)).toBeTruthy();
    expect(button(ru.dfzBtnAlreadyInApp)).toBeTruthy();
  });

  it("QR получен 3 дня назад — дата, срок и «Отсканирован»", () => {
    show({ row: row({ state: "qr_issued", qr_issued_on: "2026-11-02" }) });
    expect(screen.getByText(tFormat("ru", "dfzQrIssued", { date: "02.11.2026" }))).toBeTruthy();
    expect(screen.getByText(tFormat("ru", "dfzQrDeadline", { date: "12.11.2026" }))).toBeTruthy();
    expect(button(ru.dfzBtnActivated)).toBeTruthy();
    expect(screen.queryByText(ru.dfzQrExpired)).toBeNull();
    // Свежий QR тоже можно снять (машину списали до сканирования) — ревью F1.
    expect(button(ru.dfzBtnQrDiscarded)).toBeTruthy();
  });

  it("архивная машина со свежим QR — «QR не использован» есть", () => {
    show({ row: row({ state: "qr_issued", qr_issued_on: "2026-11-04" }), isArchived: true });
    expect(button(ru.dfzBtnQrDiscarded)).toBeTruthy();
  });

  it("держатель без имени (другая локация) — словом, а не «—»", () => {
    const events = [ev("activated", "2026-11-01"), ev("copy_issued", "2026-11-02", "empX")];
    show({ row: row({ state: "active", activated_on: "2026-11-01" }), events });
    expect(screen.getByText(ru.dfzOtherLocationEmployee)).toBeTruthy();
  });

  it("QR 11 дней — просрочен: новый QR и «QR не использован»", () => {
    show({ row: row({ state: "qr_issued", qr_issued_on: "2026-10-25" }) });
    expect(screen.getByText(ru.dfzQrExpired)).toBeTruthy();
    expect(button(ru.dfzBtnNewQr)).toBeTruthy();
    expect(button(ru.dfzBtnQrDiscarded)).toBeTruthy();
    expect(button(ru.dfzBtnActivated)).toBeNull();
  });

  it("в приложении: держатель, копии со статусами, закреплённый без копии", () => {
    const events = [
      ev("activated", "2026-11-01"),
      ev("copy_issued", "2026-11-02", "emp1"),
      ev("copy_confirmed", "2026-11-03", "emp1"),
      ev("copy_issued", "2026-11-04", "emp2"),
    ];
    show({ row: row({ state: "active", activated_on: "2026-11-01", holder_note: "Офисный телефон" }), events, assigned: "emp3" });
    expect(screen.getByText(tFormat("ru", "dfzActiveSince", { date: "01.11.2026" }))).toBeTruthy();
    expect(screen.getByText(`${ru.dfzHolderNote}: Офисный телефон`)).toBeTruthy();
    expect(screen.getByText("Ion Popescu").closest("a")?.getAttribute("href")).toBe("/employees/emp1");
    expect(screen.getByText(ru.dfzCopyConfirmed)).toBeTruthy();
    expect(screen.getByText("Anna Schmidt")).toBeTruthy();
    expect(screen.getByText(ru.dfzCopyPending)).toBeTruthy();
    // Выдана вчера, не подтверждена — ссылка i-Kfz (24 ч) уже истекла.
    expect(screen.getByText(ru.dfzCopyLinkExpired)).toBeTruthy();
    expect(button(ru.dfzBtnConfirm)).toBeTruthy();
    expect(button(ru.dfzBtnResend)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: ru.dfzBtnRevoke })).toHaveLength(2);
    expect(screen.getByText(tFormat("ru", "dfzAssignedNoCopy", { name: "Mehmet Yilmaz" }))).toBeTruthy();
    expect(button(ru.dfzBtnWaive)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: ru.dfzBtnIssue }).length).toBeGreaterThan(0);
  });

  it("в приложении без копий и без водителя — «копий пока нет»", () => {
    show({ row: row({ state: "active", activated_on: "2026-11-01" }), events: [ev("activated", "2026-11-01")] });
    expect(screen.getByText(ru.dfzCopiesNone)).toBeTruthy();
    expect(screen.getByText(`${ru.dfzHolderNote}: ${ru.dfzHolderUnknown}`)).toBeTruthy();
  });

  it("недействителен — дата удаления и «Новый QR-код получен»", () => {
    show({ row: row({ state: "invalid", activated_on: "2026-11-01", invalidated_on: "2026-11-04" }) });
    expect(screen.getByText(tFormat("ru", "dfzInvalidSince", { date: "04.11.2026" }))).toBeTruthy();
    expect(button(ru.dfzBtnNewQr)).toBeTruthy();
  });
});

describe("VehicleDfzSection: телефон фирмы подставляется", () => {
  it("«QR-код получен» на новой машине — поле уже с телефоном, записанным у фирмы последним", () => {
    show({ row: null, holderDefault: "Офисный iPhone" });
    fireEvent.click(button(ru.dfzBtnQrIssued)!);
    expect((screen.getByLabelText(ru.dfzHolderNote) as HTMLInputElement).value).toBe("Офисный iPhone");
  });
  it("у машины свой телефон — он важнее общего", () => {
    show({ row: row({ state: "qr_issued", qr_issued_on: "2026-10-20", holder_note: "Телефон склада" }), holderDefault: "Офисный iPhone" });
    fireEvent.click(button(ru.dfzBtnNewQr)!);
    expect((screen.getByLabelText(ru.dfzHolderNote) as HTMLInputElement).value).toBe("Телефон склада");
  });
});

describe("VehicleDfzSection: право и архив", () => {
  it("без права на правку автопарка — ни одной кнопки, тексты на месте", () => {
    const events = [ev("activated", "2026-11-01"), ev("copy_issued", "2026-11-04", "emp2")];
    show({ row: row({ state: "active", activated_on: "2026-11-01" }), events, assigned: "emp3", canEditRight: false });
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.getByText("Anna Schmidt")).toBeTruthy();
    expect(screen.getByText(ru.dfzCopyPending)).toBeTruthy();
  });

  it("без права и без DFZ — только слова", () => {
    show({ row: null, canEditRight: false });
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.getByText(ru.dfzNone)).toBeTruthy();
  });

  it("архивная машина с правом: «Оригинал удалён» есть, «Выдать копию» нет", () => {
    const events = [ev("activated", "2026-11-01"), ev("copy_issued", "2026-11-02", "emp1")];
    show({ row: row({ state: "active", activated_on: "2026-11-01" }), events, assigned: "emp3", isArchived: true });
    expect(button(ru.dfzBtnIssue)).toBeNull();
    expect(button(ru.dfzBtnWaive)).toBeNull();
    // Отозвать копию у архивной машины можно — это уборка, а не выдача.
    expect(button(ru.dfzBtnRevoke)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: ru.more }));
    expect(button(ru.dfzBtnInvalidate)).toBeTruthy();
  });

  it("архивная машина без DFZ: кнопок выдачи QR нет", () => {
    show({ row: null, isArchived: true });
    expect(button(ru.dfzBtnQrIssued)).toBeNull();
    expect(button(ru.dfzBtnAlreadyInApp)).toBeNull();
  });
});

describe("VehicleDfzSection: выдача через WhatsApp", () => {
  it("сначала запись, потом ссылка «Открыть WhatsApp» с номером и текстом", async () => {
    const actions = await import("@/lib/actions/dfz");
    vi.mocked(actions.issueDfzCopy).mockResolvedValue({ ok: true, eventId: "new" });
    const open = vi.spyOn(window, "open");
    show({ row: row({ state: "active", activated_on: "2026-11-01" }), events: [ev("activated", "2026-11-01")], assigned: "emp1" });
    fireEvent.click(screen.getAllByRole("button", { name: ru.dfzBtnIssue })[0]);
    // Закреплённый водитель выбран, язык — по гражданству (RO), номер разобран до нажатия.
    expect((screen.getByLabelText(ru.dfzFieldLang) as HTMLSelectElement).value).toBe("ro");
    expect(screen.getByText(tFormat("ru", "dfzPhoneParsed", { phone: "+491761234567" }))).toBeTruthy();
    expect(screen.queryByLabelText(ru.dfzFieldReliefUntil)).toBeNull();
    fireEvent.change(screen.getByLabelText(ru.dfzFieldLink), { target: { value: "https://ikfz.example/abc" } });
    fireEvent.click(screen.getByRole("button", { name: ru.dfzBtnSendWa }));
    const link = await screen.findByRole("link", { name: ru.dfzBtnOpenWa });
    expect(vi.mocked(actions.issueDfzCopy)).toHaveBeenCalledWith(
      expect.objectContaining({ vehicleId: "veh", employeeId: "emp1", linkSent: true, reliefUntil: null }),
    );
    // Ссылка i-Kfz на сервер не уходит.
    expect(JSON.stringify(vi.mocked(actions.issueDfzCopy).mock.calls)).not.toContain("ikfz.example");
    const href = link.getAttribute("href")!;
    expect(href.startsWith("https://wa.me/491761234567?text=")).toBe(true);
    expect(decodeURIComponent(href.split("text=")[1])).toContain("Ion Popescu, Fahrzeugschein-ul tău pentru KW-BL 21");
    expect(decodeURIComponent(href)).toContain("https://ikfz.example/abc");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(open).not.toHaveBeenCalled();
    open.mockRestore();
  });

  it("подменный водитель — поле «Подмена до»; без телефона — WhatsApp выключен, «Только отметить» есть", () => {
    show({ row: row({ state: "active", activated_on: "2026-11-01" }), events: [ev("activated", "2026-11-01")], assigned: "emp1" });
    fireEvent.click(screen.getAllByRole("button", { name: ru.dfzBtnIssue })[0]);
    fireEvent.change(screen.getByLabelText(ru.dfzFieldEmployee), { target: { value: "emp2" } });
    expect(screen.getByLabelText(ru.dfzFieldReliefUntil)).toBeTruthy();
    expect(screen.getByText(ru.dfzNoPhone)).toBeTruthy();
    expect((screen.getByRole("button", { name: ru.dfzBtnSendWa }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: ru.dfzBtnMarkOnly }) as HTMLButtonElement).disabled).toBe(false);
  });
});
