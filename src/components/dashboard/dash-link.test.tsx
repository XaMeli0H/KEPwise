// «Все локации» (07.10): вход в депо (`/locations/open`) — только обычной ссылкой
// `<a>`: это GET с побочным эффектом (меняет локацию), и полный переход нужен,
// чтобы перерисовалась шапка. `<Link>` дал бы клиентский переход (и мог бы
// предзагрузить адрес — молча переключить депо). Остальные ссылки дашборда — `<Link>`,
// как прежде. Подставной Link метит себя data-next-link, чтобы их различить.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  // prefetch — проп Link, не атрибут: в DOM его не пускаем.
  default: ({ href, children, ...rest }: { href: string; children: ReactNode; prefetch?: boolean }) => {
    delete rest.prefetch;
    return (
      <a href={href} data-next-link="" {...rest}>
        {children}
      </a>
    );
  },
}));

import { deadlineMonths, type DeadlineItem } from "@/lib/dashboard/deadlines";
import type { AttentionGroup } from "@/lib/dashboard/attention";
import { locationsOpenHref } from "@/lib/auth/scope";
import { AttentionCard } from "./attention-card";
import { DeadlineStrip } from "./deadline-strip";
import { ListCard } from "./list-card";

afterEach(cleanup);

const open = locationsOpenHref("S", "/fleet/v2");
const isLink = (a: HTMLElement) => a.hasAttribute("data-next-link");

describe("ListCard", () => {
  it("строка в депо — обычная <a>, строка в карточку — Link", () => {
    render(
      <ListCard
        title="Свободны"
        lines={[
          { text: "B-SS 1", href: open },
          { text: "B-HH 2", href: "/fleet/v1" },
        ]}
        emptyText=""
        moreLabel={() => ""}
        lessLabel=""
      />,
    );
    const a = screen.getByRole("link", { name: "B-SS 1" });
    expect(a).toHaveAttribute("href", open);
    expect(isLink(a)).toBe(false);
    expect(isLink(screen.getByRole("link", { name: "B-HH 2" }))).toBe(true);
  });
});

describe("AttentionCard", () => {
  it("имя со ссылкой в депо — обычная <a>; заголовок группы на «Выбери локацию» — Link", () => {
    const groups: AttentionGroup[] = [
      {
        id: "service",
        severity: "red",
        count: 1,
        label: "Сервис",
        href: "/locations/pick?next=%2Ffleet",
        items: [{ label: "B-SS 1", href: open, note: "Süd" }],
      },
    ];
    render(<AttentionCard title="Внимание" okText="" moreLabel={() => ""} lessLabel="" groups={groups} />);
    const item = screen.getByRole("link", { name: "B-SS 1" });
    expect(item).toHaveAttribute("href", open);
    expect(isLink(item)).toBe(false);
    expect(isLink(screen.getByRole("link", { name: /Сервис/ }))).toBe(true);
  });
});

describe("DeadlineStrip", () => {
  const today = "2026-10-05";
  const kindLabels = { hu: "HU", registration: "Zul", insuranceDoc: "V", leasing: "L", warranty: "G", maintenancePackage: "W", policyEnd: "P", policyNotice: "K", extinguisher: "F" };
  const item = (vehicleId: string, plate: string, orgId: string, date: string): DeadlineItem => ({ date, kind: "hu", vehicleId, plate, orgId, overdue: false });

  it("«Все локации»: срок ведёт в депо машины обычной <a> — и одиночная строка, и раскрытая группа", () => {
    render(
      <DeadlineStrip
        title="Сроки"
        months={deadlineMonths([item("v2", "B-SS 1", "S", "2026-11-02"), item("h1", "B-HH 1", "H", "2026-12-01"), item("h2", "B-HH 2", "H", "2026-12-03")], today)}
        locale="ru"
        kindLabels={kindLabels}
        allScope
      />,
    );
    const single = screen.getByRole("link", { name: /B-SS 1/ });
    expect(single).toHaveAttribute("href", locationsOpenHref("S", "/fleet/v2"));
    expect(isLink(single)).toBe(false);
    fireEvent.click(screen.getByRole("button"));
    const h1 = screen.getByRole("link", { name: /B-HH 1/ });
    expect(h1).toHaveAttribute("href", locationsOpenHref("H", "/fleet/h1"));
    expect(isLink(h1)).toBe(false);
  });

  it("обычный режим: карточка машины тем же Link, что и раньше", () => {
    render(<DeadlineStrip title="Сроки" months={deadlineMonths([item("v2", "B-SS 1", "S", "2026-11-02")], today)} locale="ru" kindLabels={kindLabels} />);
    const a = screen.getByRole("link", { name: /B-SS 1/ });
    expect(a).toHaveAttribute("href", "/fleet/v2");
    expect(isLink(a)).toBe(true);
  });
});
