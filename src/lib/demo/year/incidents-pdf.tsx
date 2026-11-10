// src/lib/demo/year/incidents-pdf.tsx — рендер Unfallbericht для части «incidents».
//
// Отдельный модуль, чтобы renderToBuffer, документ и регистрация шрифтов шли из ОДНОГО экземпляра
// @react-pdf/renderer: под tsx .tsx-файлы грузятся как CJS, и импорт renderer-а из .ts дал бы второй
// (ESM) экземпляр, где шрифт «Report» не зарегистрирован. Сам документ — настоящий бланк приложения.
import { renderToBuffer, type DocumentProps } from "@react-pdf/renderer";
import React from "react";
import { prepareReportFonts } from "@/lib/reports/render/fonts";
import { UnfallberichtPdf, type UnfallberichtData } from "@/lib/reports/unfallbericht/document";

export async function renderUnfallbericht(data: UnfallberichtData): Promise<Buffer> {
  await prepareReportFonts();
  const element = React.createElement(UnfallberichtPdf, { data }) as React.ReactElement<DocumentProps>;
  return renderToBuffer(element);
}
