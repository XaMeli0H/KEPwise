// Блок Personalfragebogen в карточке (/qa 01.10):
//  — без права «Personal» и без заполненных фактов блок раскрывался пустым —
//    теперь одна приглушённая строка, кто эти данные ведёт;
//  — стёртому по ст. 17 нет ни списка пробелов, ни кнопки PDF, ни этой строки.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor, t } from "@/lib/i18n/messages";
import { PersonalfragebogenBlock } from "./personalfragebogen-block";

afterEach(cleanup);

const renderBlock = (p: Partial<Parameters<typeof PersonalfragebogenBlock>[0]> = {}) =>
  render(
    <I18nProvider locale="de" messages={messagesFor("de")}>
      <PersonalfragebogenBlock
        employeeId="e1"
        locale="de"
        facts={[]}
        health={null}
        gaps={null}
        canLink={false}
        companyHref={null}
        {...p}
      />
    </I18nProvider>,
  );

describe("PersonalfragebogenBlock — пустые состояния", () => {
  it("без права hr и без фактов — строка «pflegt die Personalabteilung», а не пустота", () => {
    renderBlock();
    expect(screen.getByText(t("de", "pfbEmptyNoRight"))).toBeTruthy();
  });

  it("есть факты — строки нет", () => {
    renderBlock({ facts: [{ label: "Steuer-ID", value: "12 345 678 901" }] });
    expect(screen.queryByText(t("de", "pfbEmptyNoRight"))).toBeNull();
  });

  it("кадровик (список пробелов есть) — строки нет, кнопка PDF есть", () => {
    renderBlock({ gaps: [] });
    expect(screen.queryByText(t("de", "pfbEmptyNoRight"))).toBeNull();
    expect(screen.getByText(t("de", "pfbDownload"))).toBeTruthy();
  });

  it("стёртый: ни строки, ни списка, ни кнопки PDF — только «удалено по ст. 17»", () => {
    renderBlock({ erased: true });
    expect(screen.getByText(t("de", "pfbErased"))).toBeTruthy();
    expect(screen.queryByText(t("de", "pfbEmptyNoRight"))).toBeNull();
    expect(screen.queryByText(t("de", "pfbDownload"))).toBeNull();
  });
});
