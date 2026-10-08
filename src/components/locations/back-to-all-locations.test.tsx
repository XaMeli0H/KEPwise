// «← Все локации» на списке в одной локации (/qa 08.10, U4): кнопка зовёт
// switchToAllLocations с адресом списка и его фильтрами; списки рисуют её по
// правилу backToAllShown.
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { messagesFor } from "@/lib/i18n/messages";

const switchToAllLocations = vi.fn<(...a: unknown[]) => Promise<void>>(async () => {});
vi.mock("@/lib/actions/depots", () => ({
  switchToAllLocations: (...a: unknown[]) => switchToAllLocations(...a),
}));

const { BackToAllLocations } = await import("./back-to-all-locations");

afterEach(cleanup);

describe("BackToAllLocations", () => {
  it("нажатие включает общий вид с адресом списка", async () => {
    const ru = messagesFor("ru");
    render(<BackToAllLocations locale="ru" stayOn="/fleet?loc=S&stage=active" />);
    fireEvent.click(screen.getByRole("button", { name: new RegExp(ru.allLocTitle) }));
    await vi.waitFor(() => expect(switchToAllLocations).toHaveBeenCalled());
    expect(switchToAllLocations.mock.calls[0][0]).toBe("/fleet?loc=S&stage=active");
  });

  it("списки автопарка и сотрудников рисуют её по backToAllShown", () => {
    const fleet = readFileSync("src/app/(app)/fleet/page.tsx", "utf8");
    const emp = readFileSync("src/app/(app)/employees/page.tsx", "utf8");
    expect(fleet).toMatch(/backToAllShown\(session, params\.loc\) && \(\s*<BackToAllLocations[^>]*stayOn=\{listStayOn\("\/fleet", params\)\}/);
    expect(emp).toMatch(/backToAllShown\(session, sp\.loc\) && \(\s*<BackToAllLocations[^>]*stayOn=\{listStayOn\("\/employees", sp\)\}/);
  });
});
