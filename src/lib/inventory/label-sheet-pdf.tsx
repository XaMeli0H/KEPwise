// PDF листа QR-наклеек A4 (спек 9, п. 3): QR-вектор, номер крупно, короткое
// название, фирма. Геометрия — label-sheet.ts (пункты, левый верхний угол).
//
// Печатать только в 100 %, без «по размеру страницы»: сдвиг сетки на миллиметр
// уводит текст за край наклейки. Поля расчётные — до выпуска их сверяют на живом
// листе; для проверки есть режим `frame` (тонкие рамки ячеек, печатать на обычной
// бумаге и сложить с настоящим листом на просвет).
import React from "react";
import { Document, Page, Path, Svg, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { REPORT_FONT_STACK, prepareReportFonts } from "@/lib/reports/render/fonts";
import { A4, labelFormat, labelLayout, labelsPerPage, type LabelFormat } from "./label-sheet";
import { numberFontSize, numberLines, shortName } from "./label-text";
import { itemShortUrl, qrPath } from "./qr";

export interface LabelSheetItem {
  id: string;
  inventory_number: string;
  name: string;
  /** Код короткой ссылки (235): QR ведёт на /I/<код>, uuid-наклейки работают и дальше. */
  qr_code: string;
}

const MM = 72 / 25.4;
const INK = "#000000";

function Label({ item, company, format, x, y, frame }: {
  item: LabelSheetItem;
  company: string;
  format: LabelFormat;
  x: number;
  y: number;
  frame: boolean;
}) {
  const f = labelFormat(format);
  const big = format === "70x37";
  const pad = (big ? 3.5 : 2.5) * MM;
  const side = f.height - 2 * pad;
  const textW = f.width - side - 3 * pad;
  const qr = qrPath(itemShortUrl(item.qr_code));
  const lines = numberLines(item.inventory_number, textW);
  const longest = lines.reduce((a, b) => (Array.from(b).length > Array.from(a).length ? b : a), "");
  const numSize = numberFontSize(longest, textW, big ? 15 : 11);
  return (
    <View
      style={{
        position: "absolute", left: x, top: y, width: f.width, height: f.height, padding: pad, flexDirection: "row",
        ...(frame ? { borderWidth: 0.4, borderColor: "#999999", borderStyle: "dashed" as const } : {}),
      }}
    >
      <View style={{ width: side, height: side }}>
        <Svg width={side} height={side} viewBox={`0 0 ${qr.size} ${qr.size}`}>
          <Path d={qr.d} fill={INK} />
        </Svg>
      </View>
      <View style={{ width: textW, marginLeft: pad, justifyContent: "space-between" }}>
        <View>
          <Text style={{ fontFamily: REPORT_FONT_STACK, fontWeight: 700, fontSize: numSize, color: INK, lineHeight: 1.1 }}>
            {lines.join("\n")}
          </Text>
          <Text style={{ fontFamily: REPORT_FONT_STACK, fontSize: big ? 8 : 6.2, color: INK, marginTop: 1.5, lineHeight: 1.2, maxLines: Math.max(1, (big ? 3 : 2) - (lines.length - 1)) }}>
            {shortName(item.name, big ? 48 : 28)}
          </Text>
        </View>
        <Text style={{ fontFamily: REPORT_FONT_STACK, fontSize: big ? 6 : 5, color: "#444444", maxLines: 1 }}>
          {shortName(company, big ? 40 : 26)}
        </Text>
      </View>
    </View>
  );
}

/** PDF листа наклеек. `start` — позиция на первом листе (допечатка начатого листа). */
export async function renderLabelSheet(opts: {
  items: LabelSheetItem[];
  company: string;
  format: LabelFormat;
  start: number;
  frame?: boolean;
}): Promise<Buffer> {
  await prepareReportFonts();
  const { items, company, format } = opts;
  const places = labelLayout(format, items.length, opts.start);
  const pages = places.length ? places[places.length - 1].page + 1 : 1;
  const f = labelFormat(format);
  const doc = (
    <Document
      title={`QR-Etiketten ${f.caption}`}
      subject={`A4, ${labelsPerPage(format)} pro Bogen — Drucken in 100 % (keine Seitenanpassung); Raster vor dem Serienausdruck am echten Bogen prüfen`}
      author={company}
      creator="KEPwise"
      producer="KEPwise"
      language="de"
    >
      {Array.from({ length: pages }, (_, p) => (
        <Page key={p} size={[A4.width, A4.height]} style={{ padding: 0 }}>
          {places.flatMap((place, i) =>
            place.page === p ? [<Label key={items[i].id} item={items[i]} company={company} format={format} x={place.x} y={place.y} frame={Boolean(opts.frame)} />] : [],
          )}
        </Page>
      ))}
    </Document>
  );
  return renderToBuffer(doc);
}
