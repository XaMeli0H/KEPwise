import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { deadlineMonths, type DeadlineItem } from "@/lib/dashboard/deadlines";
import { BlockSkeleton } from "./block-skeleton";
import { FailedBlock } from "./failed-block";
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
  // Строка — несколько текстовых узлов (номер и дата в неразрывном span): ищем по title.
  const line = (text: string) => document.querySelector(`[title="${text}"]`);
  it("три месяца, строки «вид номер · дата», просрочка красным с пометкой", () => {
    const { container } = render(
      <DeadlineStrip title="Сроки" months={deadlineMonths(items, today)} locale="ru" kindLabels={kindLabels} hiddenNote="Полисы скрыты" overdueLabel="просрочено" />,
    );
    expect(line("HU KW 1 · 01.10 · просрочено")).toHaveClass("text-danger");
    expect(line("HU KW 1 · 01.10 · просрочено")).toHaveTextContent("HU KW 1 · 01.10 · просрочено");
    expect(line("Zulassung KW 2 · 14.11")).not.toHaveClass("text-danger");
    expect(screen.getByText("Полисы скрыты")).toBeInTheDocument();
    expect(container.querySelectorAll("circle")).toHaveLength(2);
  });

  it("срок текущего месяца — красным и точка, и строка; без пометки «просрочено»", () => {
    const soon: DeadlineItem[] = [{ date: "2026-10-20", kind: "leasing", vehicleId: "3", plate: "KW 3", overdue: false }];
    const { container } = render(
      <DeadlineStrip title="Сроки" months={deadlineMonths(soon, today)} locale="ru" kindLabels={kindLabels} overdueLabel="просрочено" />,
    );
    expect(line("Leasing KW 3 · 20.10")).toHaveClass("text-danger");
    expect(container.querySelector("circle")).toHaveClass("fill-danger");
  });
});

describe("BlockSkeleton", () => {
  it("высота из пропса", () => {
    const { container } = render(<BlockSkeleton h="h-40" />);
    expect(container.firstElementChild).toHaveClass("h-40", "animate-pulse");
  });
});

describe("«Свободны сегодня» — пустой список", () => {
  // Пусто не значит «все в работе»: машины в ремонте и сломанные тоже не свободны
  // (QA 05.10). Текст нейтральный во всех шести языках.
  it("нейтральная подпись, без «все в работе»", async () => {
    const { t, LOCALES } = await import("@/lib/i18n/messages");
    expect(t("ru", "dashFreeEmpty")).toBe("Свободных машин нет");
    expect(t("de", "dashFreeEmpty")).toBe("Keine freien Fahrzeuge");
    for (const l of LOCALES) expect(t(l, "dashFreeEmpty")).not.toMatch(/в работе|im Einsatz|în lucru|in use|kullanımda|w użyciu/i);
  });
});

describe("FailedBlock", () => {
  it("называет блок: заголовок и строка об отказе", () => {
    render(<FailedBlock title="Сроки на 90 дней" text="Блок не загрузился — обнови страницу." />);
    const card = screen.getByTestId("dash-failed");
    expect(card).toHaveTextContent("Сроки на 90 дней");
    expect(screen.getByRole("heading", { name: "Сроки на 90 дней" })).toBeInTheDocument();
    expect(card).toHaveTextContent("Блок не загрузился — обнови страницу.");
  });
});
