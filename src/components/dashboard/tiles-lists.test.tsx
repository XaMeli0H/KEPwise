import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { deadlineMonths, type DeadlineItem } from "@/lib/dashboard/deadlines";
import { BlockSkeleton } from "./block-skeleton";
import { DashTiles } from "./tiles";
import { DeadlineStrip } from "./deadline-strip";
import { ListCard } from "./list-card";

afterEach(cleanup);

describe("DashTiles", () => {
  it("ссылка с aria-pressed и текстом «N подпись»", () => {
    render(
      <DashTiles
        tiles={[
          { label: "в работе", n: 41, href: "/fleet?stage=active", pressed: true, tone: "text-success" },
          { label: "свободны", n: 5, href: "/fleet?stage=free", pressed: false },
        ]}
      />,
    );
    const a = screen.getByRole("link", { name: /41/ });
    expect(a).toHaveAttribute("aria-pressed", "true");
    expect(a).toHaveAttribute("href", "/fleet?stage=active");
    expect(a).toHaveTextContent("41 в работе");
    expect(screen.getByRole("link", { name: /5/ })).toHaveAttribute("aria-pressed", "false");
  });
});

describe("ListCard", () => {
  const lines = Array.from({ length: 8 }, (_, i) => ({ text: `Строка ${i + 1}`, href: i === 0 ? "/x" : undefined }));
  it("лимит 6, «Ещё 2» раскрывает", () => {
    render(<ListCard title="Свободны" lines={lines} emptyText="Никого" moreLabel={(n) => `Ещё ${n}`} lessLabel="Свернуть" />);
    expect(screen.getAllByRole("listitem")).toHaveLength(6);
    expect(screen.getByRole("link", { name: "Строка 1" })).toHaveAttribute("href", "/x");
    fireEvent.click(screen.getByRole("button", { name: "Ещё 2" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(8);
    const btn = screen.getByRole("button", { name: "Свернуть" });
    expect(btn).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(btn);
    expect(screen.getAllByRole("listitem")).toHaveLength(6);
  });
  it("пусто — emptyText", () => {
    render(<ListCard title="Свободны" lines={[]} emptyText="Никого" moreLabel={(n) => `Ещё ${n}`} lessLabel="Свернуть" />);
    expect(screen.getByText("Никого")).toBeInTheDocument();
  });
});

describe("DeadlineStrip", () => {
  const today = "2026-10-05";
  const items: DeadlineItem[] = [
    { date: "2026-10-01", kind: "hu", vehicleId: "1", plate: "KW 1", overdue: true },
    { date: "2026-11-14", kind: "registration", vehicleId: "2", plate: "KW 2", overdue: false },
  ];
  const kindLabels = { hu: "HU", registration: "Zulassung", insuranceDoc: "Vers.", leasing: "Leasing", warranty: "Garantie", maintenancePackage: "Wartung", policyEnd: "Police", policyNotice: "Kündigung", extinguisher: "Löscher" };
  it("три месяца, строки «вид номер · дата», просрочка красным", () => {
    const { container } = render(<DeadlineStrip title="Сроки" months={deadlineMonths(items, today)} locale="ru" kindLabels={kindLabels} hiddenNote="Полисы скрыты" />);
    expect(screen.getByText("HU KW 1 · 01.10")).toHaveClass("text-danger");
    expect(screen.getByText("Zulassung KW 2 · 14.11")).toBeInTheDocument();
    expect(screen.getByText("Полисы скрыты")).toBeInTheDocument();
    expect(container.querySelectorAll("circle")).toHaveLength(2);
  });
});

describe("BlockSkeleton", () => {
  it("высота из пропса", () => {
    const { container } = render(<BlockSkeleton h="h-40" />);
    expect(container.firstElementChild).toHaveClass("h-40", "animate-pulse");
  });
});
