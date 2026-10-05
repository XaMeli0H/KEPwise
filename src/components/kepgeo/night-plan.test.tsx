// Ночной график в листе машины (QA 30.09): поля — окном блокировки, и окно
// внутри дня тихо превращалось в рабочее время через полночь (машина заперта
// днём). Экран обязан это назвать до сохранения — как и во вкладке «Блокировки».
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";

vi.mock("@/lib/actions/kepgeo-events", () => ({
  getSchedule: async () => ({ schedule: null, running: true }),
  saveSchedule: vi.fn(),
  clearSchedule: vi.fn(),
}));

const { NightPlanBlock } = await import("./night-plan");
const ru = messagesFor("ru");

afterEach(cleanup);

describe("окно блокировки днём", () => {
  it("20:00–06:00 — без предупреждения; 08:00–17:00 — рабочее время через полночь названо", async () => {
    const { container } = render(
      <I18nProvider locale="ru" messages={ru}>
        <NightPlanBlock externalId="veh_1" canEdit onSchedule={() => {}} autoLoad />
      </I18nProvider>,
    );
    // Пока блок грузится, «Изменить» неактивна, и клик молча пропадает — под нагрузкой
    // полного прогона тест падал (05.10), как и `locks-panel`. Ждём активную кнопку и поле.
    const edit = await screen.findByRole("button", { name: ru.edit });
    await waitFor(() => expect(edit).toBeEnabled());
    fireEvent.click(edit);
    await waitFor(() => expect(container.querySelector('input[name="lockFrom"]')).not.toBeNull());
    expect(screen.queryByText(ru.kgLocksDaytime)).toBeNull();
    fireEvent.change(container.querySelector('input[name="lockFrom"]')!, { target: { value: "08:00" } });
    fireEvent.change(container.querySelector('input[name="lockUntil"]')!, { target: { value: "17:00" } });
    expect(screen.getByText(ru.kgLocksDaytime)).toBeInTheDocument();
  });
});
