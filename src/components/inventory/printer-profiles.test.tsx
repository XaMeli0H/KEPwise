// «Принтеры фирмы»: если профиль успели удалить (действие ответило invLblProfileGone),
// экран показывает причину и обновляет список — иначе удалённый принтер висит на экране,
// а каждая попытка его изменить снова упирается в отказ.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActionError } from "@/lib/actions/action-error";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
const deleteLabelProfile = vi.fn<(...a: unknown[]) => Promise<void>>();
const updateLabelProfile = vi.fn<(...a: unknown[]) => Promise<void>>();
vi.mock("@/lib/actions/inventory-label-profiles", () => ({
  createLabelProfile: vi.fn(),
  deleteLabelProfile: (...a: unknown[]) => deleteLabelProfile(...a),
  updateLabelProfile: (...a: unknown[]) => updateLabelProfile(...a),
}));

const { PrinterProfiles } = await import("./printer-profiles");
const { I18nProvider } = await import("@/lib/i18n/context");
const { messagesFor } = await import("@/lib/i18n/messages");
type FormState = import("./printer-profiles").PrinterFormState;

const ru = messagesFor("ru");
const p24 = { id: "p24", name: "Büro · P750W", model: "PT-P750W", tape_mm: 24, updated_at: "2026-10-07T10:00:00Z" };

function Host() {
  const [form, setForm] = useState<FormState>(null);
  return (
    <PrinterProfiles
      profiles={[p24]}
      canEdit
      open
      onOpenChange={() => {}}
      form={form}
      onFormChange={setForm}
      onSaved={() => {}}
    />
  );
}

function view() {
  render(
    <I18nProvider locale="ru" messages={ru}>
      <Host />
    </I18nProvider>,
  );
}

afterEach(() => {
  cleanup();
  refresh.mockReset();
  deleteLabelProfile.mockReset();
  updateLabelProfile.mockReset();
});

async function deleteAndConfirm() {
  fireEvent.click(screen.getByRole("button", { name: ru.delete }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: ru.delete }));
}

describe("PrinterProfiles: профиля уже нет", () => {
  it("удаление → invLblProfileGone: причина и обновление списка", async () => {
    deleteLabelProfile.mockRejectedValueOnce(new ActionError("invLblProfileGone"));
    view();
    await deleteAndConfirm();
    await screen.findByText(ru.invLblProfileGone);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("правка → invLblProfileGone: причина и обновление списка", async () => {
    updateLabelProfile.mockRejectedValueOnce(new ActionError("invLblProfileGone"));
    view();
    fireEvent.click(screen.getByRole("button", { name: ru.edit }));
    fireEvent.click(screen.getByRole("button", { name: ru.save }));
    await screen.findByText(ru.invLblProfileGone);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("другой отказ — причина без обновления", async () => {
    deleteLabelProfile.mockRejectedValueOnce(new ActionError("errNoRightsHere"));
    view();
    await deleteAndConfirm();
    await waitFor(() => expect(deleteLabelProfile).toHaveBeenCalled());
    await screen.findByRole("alert");
    expect(refresh).not.toHaveBeenCalled();
  });
});
