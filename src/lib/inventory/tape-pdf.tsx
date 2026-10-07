// PDF QR-наклеек на ленту Brother P-touch (спек 2026-10-07-ptouch-labels, § 6–7):
// одна наклейка — одна страница «длина × полная ширина ленты». Геометрия — tape-layout.ts.
//
// Печатать только в 100 % и без поворота: драйвер кладёт страницу на ленту 1:1, и модуль
// QR остаётся целым числом точек принтера. Название фирмы на ленту не идёт (решение
// владельца) — только в метаданные файла.
import React from "react";
import { Document, Page, Path, Svg, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { REPORT_FONT_STACK, prepareReportFonts } from "@/lib/reports/render/fonts";
import { ActionError } from "@/lib/actions/action-error";
import { qrModuleDots, type PtouchModelKey, type TapeMm } from "./ptouch-models";
import { itemShortUrl, qrPath } from "./qr";
import { tapeLayout, tapeNameText, type TapeGeometry } from "./tape-layout";

export interface TapeItem {
  id: string;
  inventory_number: string;
  name: string;
  qr_code: string;
}

const INK = "#000000";

type QrPath = ReturnType<typeof qrPath>;

/**
 * QR короткой ссылки вещи ровно той версии, на которую рассчитана раскладка (`g.qr.version`,
 * `tapeQrSpec`): иначе модуль перестаёт быть целым числом точек принтера. Ссылку, которая в эту
 * версию не влезает, отсекает ещё `tapeQrSpec`; страж — на случай расхождения. Проверяем до
 * сборки PDF: исключение изнутри рендера react-pdf теряет текст.
 */
function tapeQr(code: string, g: TapeGeometry): QrPath {
  const qr = qrPath(itemShortUrl(code), { version: g.qr.version });
  if (qr.size !== g.qr.modules) {
    throw new Error(`QR короткой ссылки — ${qr.size} модулей вместо ${g.qr.modules}: модуль не ляжет в целые точки принтера`);
  }
  return qr;
}

function TapeLabel({ item, qr, index, g }: { item: TapeItem; qr: QrPath; index: number; g: TapeGeometry }) {
  const lines = g.text.numberLines[index];
  const numberFont = g.text.numberFontPt[index];
  const nameFont = g.text.nameFontPt;
  const name = nameFont === null ? "" : tapeNameText(item.name, g);
  return (
    <Page size={[g.pageWidthPt, g.pageHeightPt]} style={{ padding: 0, position: "relative" }}>
      <View style={{ position: "absolute", left: g.qr.xPt, top: g.qr.yPt, width: g.qr.sizePt, height: g.qr.sizePt }}>
        <Svg width={g.qr.sizePt} height={g.qr.sizePt} viewBox={`0 0 ${qr.size} ${qr.size}`}>
          <Path d={qr.d} fill={INK} />
        </Svg>
      </View>
      <View
        style={{
          position: "absolute", left: g.text.xPt, top: g.text.bandTopPt, width: g.text.widthPt,
          height: g.text.bandHeightPt, justifyContent: "center",
        }}
      >
        <Text style={{ fontFamily: REPORT_FONT_STACK, fontWeight: 700, fontSize: numberFont, color: INK, lineHeight: 1.1 }}>
          {lines.join("\n")}
        </Text>
        {name ? (
          <Text style={{ fontFamily: REPORT_FONT_STACK, fontSize: nameFont!, color: INK, lineHeight: 1.2, maxLines: 1 }}>
            {name}
          </Text>
        ) : null}
      </View>
    </Page>
  );
}

/** PDF наклеек на ленту: страница на каждую вещь, одна длина на всю пачку. */
export async function renderTapeLabels(opts: {
  items: TapeItem[];
  model: PtouchModelKey;
  tape: TapeMm;
  showName: boolean;
  company: string;
}): Promise<Buffer> {
  const { items, model, tape, showName, company } = opts;
  const g = tapeLayout(model, tape, items.map((i) => ({ number: i.inventory_number, name: i.name })), showName);
  if (!g) {
    // Лента годится под QR, а ссылка в него не влезла: виноват адрес сайта, а не профиль
    // принтера. Простой Error — маршрут ответит 500 rptErrBuild и запишет причину в лог.
    if (qrModuleDots(model, tape) !== null) {
      throw new Error(
        `Короткая ссылка вещи (${itemShortUrl("2".repeat(8))}) не помещается в QR ленты ${model} ${tape} mm: слишком длинный NEXT_PUBLIC_SITE_URL`,
      );
    }
    throw new ActionError("invLblErrTapeNoQr");
  }
  const qrs = items.map((item) => tapeQr(item.qr_code, g));
  await prepareReportFonts();
  const tapeText = String(tape).replace(".", ",");
  const doc = (
    <Document
      title={`QR-Etiketten ${tapeText} mm`}
      subject={`Brother ${model}, ${tapeText} mm — Drucken in 100 %, ohne Drehung`}
      author={company}
      creator="KEPwise"
      producer="KEPwise"
      language="de"
    >
      {items.length ? (
        items.map((item, i) => <TapeLabel key={item.id} item={item} qr={qrs[i]} index={i} g={g} />)
      ) : (
        <Page size={[g.pageWidthPt, g.pageHeightPt]} />
      )}
    </Document>
  );
  return renderToBuffer(doc);
}
