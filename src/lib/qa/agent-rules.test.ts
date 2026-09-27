// Next 16.3 при `next dev` под ИИ-агентом переписывает управляемый блок в
// AGENTS.md своим текстом (generate-agent-files.js, upsert). AGENTS.md — наши
// конвенции; фреймворк их трогать не должен (решение владельца 28.09).
// Выключатель — `agentRules: false` в next.config.ts.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import nextConfig from "../../../next.config";

describe("AGENTS.md не переписывается Next", () => {
  it("next.config.ts: agentRules выключен", () => {
    expect(nextConfig.agentRules).toBe(false);
  });

  it("AGENTS.md: управляемый блок — текст проекта, а не свежая вставка next dev", () => {
    const text = readFileSync("AGENTS.md", "utf8");
    expect(text).toContain("# KEPwise — конвенции проекта");
    // Фраза, которую вставляет только генератор Next 16.3.
    expect(text).not.toContain("This block is written and re-added by `next dev`");
    // Блок один: повторный upsert не наплодил второго.
    expect(text.split("<!-- BEGIN:nextjs-agent-rules -->").length - 1).toBeLessThanOrEqual(1);
  });

  it("CLAUDE.md ссылается на AGENTS.md", () => {
    expect(readFileSync("CLAUDE.md", "utf8")).toContain("@AGENTS.md");
  });
});
