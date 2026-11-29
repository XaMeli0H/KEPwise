import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DocFacts } from "./doc-facts";

afterEach(cleanup);

describe("DocFacts", () => {
  it("ссылка «Открыть» несёт имя файла в data-file-name", () => {
    render(
      <DocFacts
        rows={[]}
        fileUrl="https://s/x.pdf"
        fileName="Führerschein – Max Mustermann – Sigma Spedition GmbH – 12.05.2019"
        openLabel="Открыть"
        noFileLabel="нет"
        editLabel="правка"
      />,
    );
    expect(screen.getByRole("link", { name: /Открыть/ }).getAttribute("data-file-name")).toBe(
      "Führerschein – Max Mustermann – Sigma Spedition GmbH – 12.05.2019",
    );
  });
  it("без fileName атрибута нет", () => {
    render(<DocFacts rows={[]} fileUrl="https://s/x.pdf" openLabel="Открыть" noFileLabel="нет" editLabel="правка" />);
    expect(screen.getByRole("link").hasAttribute("data-file-name")).toBe(false);
  });
});
