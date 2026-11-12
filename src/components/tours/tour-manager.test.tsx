import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messages } from "@/lib/i18n/messages";

vi.mock("@/lib/actions/scheduling", () => ({
  createTour: vi.fn(), saveTourNorms: vi.fn(), setTourActive: vi.fn(), updateTour: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

import { TourManager } from "./tour-manager";

afterEach(cleanup);

describe("TourManager — строка нормы FLEX под кнопкой норм туров", () => {
  it("«Сохранить нормы» стоит над строкой FLEX, а не под ней", () => {
    render(
      <I18nProvider locale="ru" messages={messages.ru}>
        <TourManager
          tours={[{ id: "t1", tour_number: "6402", zone: null, km_norm: 120, holder: null }]}
          archived={[]}
          canEdit
          flexRow={<section data-testid="flex-row">FLEX</section>}
        />
      </I18nProvider>,
    );
    const save = screen.getByRole("button", { name: messages.ru.tourNormSave });
    const flex = screen.getByTestId("flex-row");
    // Строка FLEX идёт в документе ПОСЛЕ кнопки норм туров.
    expect(save.compareDocumentPosition(flex) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
