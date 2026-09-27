// Чек-лист приёма: быстрые галочки подряд (жалоба владельца 28.09).
//  • нажатие видно сразу, не дожидаясь сервера;
//  • сохранение одного пункта не гасит соседние;
//  • пять нажатий — пять запросов, ни одно не теряется;
//  • «вкл-выкл-вкл» по одному пункту — в полёте не больше одного запроса, уходит последнее;
//  • отказ откатывает только свой пункт и называет причину;
//  • пункт, появившийся после полного оформления (204), в процент не входит.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import { ActionError } from "@/lib/actions/action-error";
import type { OnboardingItemRow } from "@/lib/personnel/onboarding-items";

type Call = { item: string; done: boolean; resolve: (v: { label: string }) => void; reject: (e: unknown) => void };
const calls: Call[] = [];
const setOnboardingItem = vi.fn(
  (input: { employee_id: string; item: string; done: boolean }) =>
    new Promise<{ label: string }>((resolve, reject) => {
      calls.push({ item: input.item, done: input.done, resolve, reject });
    }),
);
vi.mock("@/lib/actions/personnel", () => ({
  setOnboardingItem: (input: { employee_id: string; item: string; done: boolean }) => setOnboardingItem(input),
}));

const { OnboardingChecklist } = await import("./onboarding-checklist");
const ru = messagesFor("ru");

const KEYS = ["contract", "id", "scanner", "tour", "vehicle"];
const row = (key: string, patch: Partial<OnboardingItemRow> = {}): OnboardingItemRow => ({
  id: key, key, title: "", sortOrder: 0, active: true, isDefault: true, group: "office", ...patch,
});

function renderList(items: OnboardingItemRow[] = KEYS.map((k) => row(k)), onboarding: Record<string, unknown> = {}) {
  return render(
    <I18nProvider locale="ru" messages={ru}>
      <OnboardingChecklist
        employeeId="emp-1"
        jobRole="driver"
        onboarding={onboarding}
        items={items}
        groupRoles={{ field: [], office: [] }}
      />
    </I18nProvider>,
  );
}

const button = (key: string) => screen.getAllByRole("button").find((b) => b.getAttribute("data-key") === key)!;

afterEach(() => {
  cleanup();
  calls.length = 0;
  setOnboardingItem.mockClear();
});

describe("OnboardingChecklist — быстрые галочки", () => {
  it("пять нажатий подряд: все видны сразу, ни один пункт не гаснет, пять запросов", () => {
    renderList();
    for (const k of KEYS) fireEvent.click(button(k));
    for (const k of KEYS) {
      expect(button(k).getAttribute("aria-pressed")).toBe("true");
      expect((button(k) as HTMLButtonElement).disabled).toBe(false);
    }
    expect(calls.map((c) => c.item)).toEqual(KEYS);
    expect(screen.getByText("5/5 · 100%")).toBeTruthy();
  });

  it("«вкл-выкл-вкл» по одному пункту: второй запрос — только после первого и с последним значением", async () => {
    renderList();
    fireEvent.click(button("tour"));
    fireEvent.click(button("tour"));
    fireEvent.click(button("tour"));
    expect(calls).toHaveLength(1);
    expect(button("tour").getAttribute("aria-pressed")).toBe("true");
    await act(async () => calls[0].resolve({ label: "" }));
    // Первый ушёл с true, последнее желание тоже true — второй запрос не нужен.
    expect(calls).toHaveLength(1);

    fireEvent.click(button("tour")); // выкл
    fireEvent.click(button("tour")); // вкл
    fireEvent.click(button("tour")); // выкл
    expect(calls).toHaveLength(2);
    expect(calls[1].done).toBe(false);
    await act(async () => calls[1].resolve({ label: "" }));
    expect(calls).toHaveLength(2);
    expect(button("tour").getAttribute("aria-pressed")).toBe("false");
  });

  it("отказ откатывает только свой пункт и называет причину", async () => {
    renderList();
    fireEvent.click(button("id"));
    fireEvent.click(button("scanner"));
    await act(async () => calls[0].reject(new ActionError("errNoRightsHere")));
    await act(async () => calls[1].resolve({ label: "Анна · 28.09.2026, 10:00" }));
    expect(button("id").getAttribute("aria-pressed")).toBe("false");
    expect(button("scanner").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText(ru.errNoRightsHere)).toBeTruthy();
    expect(screen.getByText("Анна · 28.09.2026, 10:00")).toBeTruthy();
  });

  it("пункт, появившийся после полного оформления, не входит в процент и помечен", () => {
    const T = "2026-09-28T10:00:00.000Z";
    const items = [row("contract"), row("scanner"), row("contract_change", { introducedAt: T })];
    const done = { contract: { at: "2026-09-01T08:00:00Z", by: "u" }, scanner: { at: "2026-09-02T08:00:00Z", by: "u" } };
    renderList(items, done);
    expect(screen.getByText("2/2 · 100%")).toBeTruthy();
    expect(screen.getByText(ru.onboardingExemptHint)).toBeTruthy();
  });
});
