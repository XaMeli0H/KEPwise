// «Здесь этого нет — это в локации …» (/qa 08.10, U2): переход в локацию записи —
// обычной ссылкой на /locations/open с тем же путём, запасной выход — к списку.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { messagesFor } from "@/lib/i18n/messages";
import { RecordElsewhere } from "./record-elsewhere";

afterEach(cleanup);

describe("RecordElsewhere", () => {
  it("называет локацию и ведёт туда обычной <a>", () => {
    const ru = messagesFor("ru");
    render(
      <RecordElsewhere
        locale="ru"
        depot={{ id: "S", name: "Süd", isHead: false, federal_state: null }}
        path="/fleet/v1"
        back={{ href: "/fleet", label: ru.backToFleet }}
      />,
    );
    expect(screen.getByText(ru.allLocRecordElsewhere.replace("{name}", "Süd"))).toBeInTheDocument();
    const open = screen.getByRole("link", { name: ru.allLocOpenInLocation.replace("{name}", "Süd") });
    expect(open.tagName).toBe("A");
    expect(open.getAttribute("href")).toBe(`/locations/open?org=S&to=${encodeURIComponent("/fleet/v1")}`);
    expect(screen.getByRole("link", { name: ru.backToFleet }).getAttribute("href")).toBe("/fleet");
  });

  it("основная локация без названия — «Основная»", () => {
    const ru = messagesFor("ru");
    render(
      <RecordElsewhere locale="ru" depot={{ id: "H", name: "", isHead: true, federal_state: null }} path="/employees/e1" back={{ href: "/employees", label: "x" }} />,
    );
    expect(screen.getByRole("link", { name: ru.allLocOpenInLocation.replace("{name}", ru.depotHead) })).toBeInTheDocument();
  });
});
