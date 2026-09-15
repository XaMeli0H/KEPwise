// src/lib/fuel-audit/providers/index.ts — реестр адаптеров выписок по провайдеру.
import { parseHoyerXlsx, type ParsedStatement } from "./hoyer";
export { splitStation, StatementFormatError, type ParsedRow, type ParsedStatement } from "./hoyer";

export const STATEMENT_PROVIDERS = ["hoyer"] as const;
export type StatementProvider = (typeof STATEMENT_PROVIDERS)[number];

export function parseStatement(provider: StatementProvider, buffer: ArrayBuffer | Buffer): Promise<ParsedStatement> {
  switch (provider) {
    case "hoyer":
      return parseHoyerXlsx(buffer);
  }
}
