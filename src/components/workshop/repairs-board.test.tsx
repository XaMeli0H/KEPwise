// Список ремонтов: гарантия на работу сверяется с «сегодня» фирмы — истёкшая не печатается
// как действующая, а отметка «по гарантии» (работу не оплачивали) от срока не зависит.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { formatDate } from "@/lib/i18n/datetime";
import { messagesFor } from "@/lib/i18n/messages";
import type { RepairListItem } from "@/lib/maintenance/query";
import { RepairsBoard } from "./repairs-board";

const ru = messagesFor("ru");
const TZ = "Europe/Berlin";
afterEach(cleanup);

const row = (id: string, over: Partial<RepairListItem>): RepairListItem =>
  ({
    id,
    status: "done",
    kind: "repair",
    occurred_on: "2026-09-01",
    description: `Ремонт ${id}`,
    under_warranty: false,
    work_warranty_until: null,
    plateNumber: `B-KE ${id}`,
    make: "Ford",
    model: "Transit",
    locationLabel: "",
    authorName: "",
    total: 0,
    ...over,
  }) as RepairListItem;

const text = (key: string, iso: string) => ru[key].replace("{date}", formatDate(iso, TZ, "ru"));

describe("RepairsBoard — гарантия на работу", () => {
  it("действует (в том числе в последний день) — «до …»; истекла — «истекла …», приглушённо", () => {
    render(
      <RepairsBoard
        repairs={[
          row("1", { work_warranty_until: "2026-10-11" }),
          row("2", { work_warranty_until: "2026-10-10" }),
          row("3", {}),
        ]}
        locale="ru"
        tz={TZ}
        today="2026-10-11"
        showLocation={false}
      />,
    );
    expect(screen.getByText(text("repairWarrantyUntil", "2026-10-11"))).toHaveClass("text-accent");
    expect(screen.getByText(text("repairWorkWarrantyExpired", "2026-10-10"))).toHaveClass("text-muted-foreground");
    expect(screen.queryByText(text("repairWarrantyUntil", "2026-10-10"))).toBeNull();
  });

  it("«по гарантии» — отдельная отметка: видна и без срока, и рядом с истёкшим сроком", () => {
    render(
      <RepairsBoard
        repairs={[row("1", { under_warranty: true }), row("2", { under_warranty: true, work_warranty_until: "2026-01-01" })]}
        locale="ru"
        tz={TZ}
        today="2026-10-11"
        showLocation={false}
      />,
    );
    expect(screen.getAllByText(ru.repairWarranty)).toHaveLength(2);
    expect(screen.getByText(text("repairWorkWarrantyExpired", "2026-01-01"))).toBeInTheDocument();
  });
});

describe("закрытые ремонты по месяцам", () => {
  it("byMonth: новые месяцы сверху, порядок строк внутри месяца сохраняется", async () => {
    const { byMonth } = await import("./repairs-board");
    const groups = byMonth([
      { id: "a", occurred_on: "2026-09-21" },
      { id: "b", occurred_on: "2026-10-11" },
      { id: "c", occurred_on: "2026-09-06" },
    ]);
    expect(groups.map((g) => g.month)).toEqual(["2026-10", "2026-09"]);
    expect(groups[1].rows.map((r) => r.id)).toEqual(["a", "c"]);
  });

  it("monthTitle: «Октябрь 2026» без «г.», по-немецки «Oktober 2026»", async () => {
    const { monthTitle } = await import("./repairs-board");
    expect(monthTitle("2026-10", "ru")).toBe("Октябрь 2026");
    expect(monthTitle("2026-10", "de")).toBe("Oktober 2026");
  });
});
