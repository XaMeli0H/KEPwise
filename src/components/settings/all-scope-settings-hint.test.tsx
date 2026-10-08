// /settings в «Все локации» (/qa 08.10, R2/U6): блоки фирмы и локации скрыты
// (личный режим страницы), и без строки-объяснения админ, пришедший одобрить
// запрос поддержки или найти журнал доступа провайдера, видел, как половина
// страницы пропала. Теперь — пунктирная строка с причиной и ссылка на выбор
// локации с возвратом в настройки.
import { readFileSync } from "node:fs";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { messagesFor } from "@/lib/i18n/messages";
import { AllScopeSettingsHint } from "./all-scope-settings-hint";

afterEach(cleanup);

describe("AllScopeSettingsHint", () => {
  it("причина и обычная ссылка «Выбери локацию» с возвратом в /settings", () => {
    const ru = messagesFor("ru");
    render(<AllScopeSettingsHint locale="ru" />);
    expect(screen.getByText(ru.allLocSettingsHint)).toBeInTheDocument();
    const link = screen.getByRole("link", { name: ru.allLocReportPick });
    expect(link.tagName).toBe("A");
    expect(link.getAttribute("href")).toBe(`/locations/pick?next=${encodeURIComponent("/settings")}`);
  });

  it("страница настроек рисует строку ровно в личном режиме (общий вид)", () => {
    const src = readFileSync("src/app/(app)/settings/page.tsx", "utf8");
    expect(src).toMatch(/\{personalOnly && <AllScopeSettingsHint locale=\{locale\} \/>\}/);
  });
});
