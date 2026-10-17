// Атрибуты прихода: живая сумма до сохранения, поставщик с подсказками, вид прихода.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import { ReceiptExtras, grossOfNet } from "./receipt-extras";

const ru = messagesFor("ru");
afterEach(cleanup);

const show = (over: Partial<Parameters<typeof ReceiptExtras>[0]> = {}) => {
  const onSupplier = vi.fn();
  const onAdjustment = vi.fn();
  render(
    <I18nProvider locale="ru" messages={ru}>
      <ReceiptExtras
        supplier=""
        onSupplier={onSupplier}
        suggestions={["Würth", "ATU"]}
        isAdjustment={false}
        onAdjustment={onAdjustment}
        quantity="20"
        unitPrice="4"
        unitLabel="литр"
        fieldCls=""
        {...over}
      />
    </I18nProvider>,
  );
  return { onSupplier, onAdjustment };
};

describe("ReceiptExtras", () => {
  it("показывает сумму строки до сохранения: цену упаковки вместо цены за литр видно сразу", () => {
    show();
    expect(screen.getByText(/20 литр × 4,00 € = 80,00 €/)).toBeInTheDocument();
  });

  it("под суммой нетто у закупки — брутто с MwSt 19 %", () => {
    show();
    expect(screen.getByText(/80,00 € нетто/)).toBeInTheDocument();
    expect(screen.getByText("Брутто с НДС 19 %: 95,20 € (НДС 15,20 €)")).toBeInTheDocument();
  });

  it("у «Остатка / корректировки» брутто нет: это не покупка", () => {
    show({ isAdjustment: true });
    expect(screen.queryByText(/Брутто/)).toBeNull();
  });

  it("брутто считается в центах без дробных хвостов", () => {
    expect(grossOfNet(80)).toEqual({ gross: 95.2, vat: 15.2 });
    expect(grossOfNet(0.1 + 0.2)).toEqual({ gross: 0.36, vat: 0.06 });
    expect(grossOfNet(0)).toEqual({ gross: 0, vat: 0 });
  });

  it("без цены или количества суммы нет", () => {
    show({ unitPrice: "" });
    expect(screen.queryByText(/=/)).toBeNull();
  });

  it("подсказка поставщика подставляется одним нажатием", () => {
    const { onSupplier } = show();
    fireEvent.click(screen.getByRole("button", { name: "ATU" }));
    expect(onSupplier).toHaveBeenCalledWith("ATU");
  });

  it("«Остаток / корректировка» прячет поставщика и объясняет, что это не закупка", () => {
    const { onAdjustment } = show({ isAdjustment: true });
    expect(screen.queryByLabelText(ru.wsSupplier)).toBeNull();
    expect(screen.getByText(ru.wsReceiptAdjustmentHint)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: ru.wsReceiptPurchase }));
    expect(onAdjustment).toHaveBeenCalledWith(false);
  });
});
