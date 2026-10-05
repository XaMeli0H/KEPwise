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
const props = { title: "Требует внимания", okText: "Всё в порядке", moreLabel: (n: number) => `Ещё ${n}` };

describe("AttentionCard", () => {
  it("6 групп: видно 4 и кнопка «Ещё 2»; клик раскрывает все 6", () => {
    render(<AttentionCard {...props} groups={groups} />);
    expect(screen.getAllByTestId("attn-group")).toHaveLength(4);
    fireEvent.click(screen.getByRole("button", { name: "Ещё 2" }));
    expect(screen.getAllByTestId("attn-group")).toHaveLength(6);
    expect(screen.queryByRole("button", { name: /Ещё/ })).toBeNull();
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
  });
});
