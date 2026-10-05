import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { AttentionGroup } from "@/lib/dashboard/attention";
import { AttentionCard } from "./attention-card";

afterEach(cleanup);

const ids = ["empDocs", "onboarding", "sickNote", "briefing", "vacationCarry", "service"] as const;
const groups: AttentionGroup[] = ids.map((id, i) => ({
  id,
  severity: i === 0 ? "red" : "yellow",
  count: i + 1,
  label: `Группа ${i + 1}`,
  items: [{ label: `Имя ${i + 1}`, href: `/employees/${i}`, note: "через 3 дня" }],
}));
const props = { title: "Требует внимания", okText: "Всё в порядке", moreLabel: (n: number) => `Ещё ${n}`, lessLabel: "Свернуть" };

describe("AttentionCard", () => {
  it("6 групп: видно 4 и кнопка «Ещё 2»; клик раскрывает все 6", () => {
    render(<AttentionCard {...props} groups={groups} />);
    expect(screen.getAllByTestId("attn-group")).toHaveLength(4);
    fireEvent.click(screen.getByRole("button", { name: "Ещё 2" }));
    expect(screen.getAllByTestId("attn-group")).toHaveLength(6);
    // кнопка остаётся и сворачивает обратно
    const btn = screen.getByRole("button", { name: "Свернуть" });
    expect(btn).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(btn);
    expect(screen.getAllByTestId("attn-group")).toHaveLength(4);
  });

  it("закреплённые группы всегда видны первыми и не считаются в лимит: 2 + 5 → видно 2 + 4, «Ещё 1»", () => {
    const mk = (id: AttentionGroup["id"], n: number, pinned = false): AttentionGroup => ({
      id,
      severity: pinned ? "yellow" : "red",
      count: 1,
      label: `Г${n}`,
      items: [{ label: `И${n}`, href: `/x/${n}` }],
      ...(pinned ? { pinned: true } : {}),
    });
    // закреплённые стоят в массиве ПОСЛЕ красных — карточка всё равно ставит их вперёд
    const list = [mk("sickNote", 1), mk("briefing", 2), mk("vacationCarry", 3), mk("vehicleDocs", 4), mk("inspection", 5), mk("empDocs", 6, true), mk("onboarding", 7, true)];
    render(<AttentionCard {...props} groups={list} />);
    const rows = screen.getAllByTestId("attn-group");
    expect(rows).toHaveLength(6);
    expect(rows[0]).toHaveTextContent("Г6");
    expect(rows[1]).toHaveTextContent("Г7");
    expect(screen.getByRole("button", { name: "Ещё 1" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ещё 1" }));
    expect(screen.getAllByTestId("attn-group")).toHaveLength(7);
  });

  it("только закреплённые (хоть 3 штуки) — все видны, кнопки нет", () => {
    const pinnedOnly: AttentionGroup[] = groups.slice(0, 3).map((g) => ({ ...g, pinned: true }));
    render(<AttentionCard {...props} groups={pinnedOnly} />);
    expect(screen.getAllByTestId("attn-group")).toHaveLength(3);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("4 группы — кнопки нет", () => {
    render(<AttentionCard {...props} groups={groups.slice(0, 4)} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("пусто — okText вместо групп", () => {
    render(<AttentionCard {...props} groups={[]} />);
    expect(screen.getByText("Всё в порядке")).toBeInTheDocument();
    expect(screen.queryAllByTestId("attn-group")).toHaveLength(0);
  });

  it("сводная группа показывает summary без имён; заголовок — ссылка при href", () => {
    const g: AttentionGroup = { id: "missingReg", severity: "yellow", count: 3, label: "Нет Zulassung", items: [], href: "/fleet", summary: "У 3 машин нет Zulassung" };
    render(<AttentionCard {...props} groups={[g]} />);
    expect(screen.getByText("У 3 машин нет Zulassung")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Нет Zulassung/ })).toHaveAttribute("href", "/fleet");
    // число несёт сводная строка: в заголовке «(N)» нет, иначе «(3)» и «у 3 машин» дублируют друг друга
    expect(screen.getByRole("link", { name: "Нет Zulassung" })).toBeInTheDocument();
    expect(screen.queryByText(/\(3\)/)).toBeNull();
  });

  it("сводная группа без href — заголовок простой подпись, не ссылка", () => {
    const g: AttentionGroup = { id: "missingReg", severity: "yellow", count: 3, label: "Нет Zulassung", items: [], summary: "У 3 машин нет Zulassung" };
    render(<AttentionCard {...props} groups={[g]} />);
    expect(screen.getByText("Нет Zulassung")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });

  const people = (n: number): AttentionGroup => ({
    id: "empDocs",
    severity: "yellow",
    count: n,
    label: "Документы",
    items: "ABCDEF".slice(0, n).split("").map((c) => ({ label: c, href: `/employees/${c}` })),
  });

  it("строка как на телефоне: «Label (5): A, B, C, D +1»", () => {
    render(<AttentionCard {...props} groups={[people(5)]} />);
    expect(screen.getByTestId("attn-group").textContent).toBe("Документы (5): A, B, C, D +1");
  });

  it("6 имён: видно 4 и «+2»; клик раскрывает все 6 у этой группы", () => {
    render(<AttentionCard {...props} groups={[people(6)]} />);
    expect(screen.queryByRole("link", { name: "E" })).toBeNull();
    const more = screen.getByRole("button", { name: "+2" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(more);
    expect(screen.getByRole("link", { name: "F" })).toHaveAttribute("href", "/employees/F");
    expect(screen.getAllByRole("link")).toHaveLength(6);
  });

  it("с href заголовок вместе с числом — ссылка", () => {
    render(<AttentionCard {...props} groups={[{ ...people(2), href: "/employees?x=1" }]} />);
    expect(screen.getByRole("link", { name: "Документы (2)" })).toHaveAttribute("href", "/employees?x=1");
  });

  it("пояснения строк видны: «KW BL 421 — осталось 300 км»", () => {
    const g: AttentionGroup = {
      id: "service",
      severity: "yellow",
      count: 2,
      label: "ТО по пробегу",
      items: [
        { label: "KW BL 421", href: "/fleet/1", note: "осталось 300 км" },
        { label: "KW BL 43", href: "/fleet/2", note: "просрочено на 100 км" },
      ],
    };
    render(<AttentionCard {...props} groups={[g]} />);
    expect(screen.getByTestId("attn-group").textContent).toBe(
      "ТО по пробегу (2): KW BL 421 — осталось 300 км, KW BL 43 — просрочено на 100 км",
    );
  });
  it("строка «Не показано по правам» — и при группах, и при пустой карточке; без скрытого — нет", () => {
    const hiddenText = "Не показано по правам: инструктажи, полисы";
    const { rerender } = render(<AttentionCard {...props} groups={groups.slice(0, 1)} hiddenText={hiddenText} />);
    expect(screen.getByTestId("attn-hidden")).toHaveTextContent(hiddenText);
    rerender(<AttentionCard {...props} groups={[]} hiddenText={hiddenText} />);
    expect(screen.getByText("Всё в порядке")).toBeInTheDocument();
    expect(screen.getByTestId("attn-hidden")).toHaveTextContent(hiddenText);
    rerender(<AttentionCard {...props} groups={[]} />);
    expect(screen.queryByTestId("attn-hidden")).toBeNull();
  });
});
