// Фильтры списка ремонтов показывают РАЗОБРАННОЕ значение: устаревший id в адресе — «все», а не пустой контрол.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/workshop/repairs",
  useSearchParams: () => new URLSearchParams("vehicle=00000000-0000-0000-0000-000000000000&stage=bogus"),
}));

const { RepairsFilters } = await import("./repairs-filters");
const { I18nProvider } = await import("@/lib/i18n/context");
const { messagesFor } = await import("@/lib/i18n/messages");

afterEach(cleanup);

function view(props: Partial<React.ComponentProps<typeof RepairsFilters>> = {}) {
  render(
    <I18nProvider locale="ru" messages={messagesFor("ru")}>
      <RepairsFilters
        vehicles={[{ id: "v1", label: "B-AA 1" }]}
        locations={[
          { id: "o1", label: "Nord" },
          { id: "o2", label: "Süd" },
        ]}
        stage=""
        vehicle=""
        org=""
        warranty={false}
        {...props}
      />
    </I18nProvider>,
  );
}

describe("RepairsFilters", () => {
  it("устаревший адрес даёт «все», а не пустое значение", () => {
    view();
    const vehicle = screen.getByLabelText("Авто") as HTMLSelectElement;
    expect(vehicle.value).toBe("");
    expect(vehicle.selectedOptions[0]?.textContent).toBe("Все машины");
    expect((screen.getByLabelText("Статус") as HTMLSelectElement).value).toBe("");
  });

  it("выбранная машина стоит в контроле", () => {
    view({ vehicle: "v1" });
    expect((screen.getByLabelText("Авто") as HTMLSelectElement).value).toBe("v1");
  });

  it("у фирмы с одной локацией фильтра локации нет", () => {
    view({ locations: [{ id: "o1", label: "Nord" }] });
    expect(screen.queryByText("Все локации")).toBeNull();
  });
});
