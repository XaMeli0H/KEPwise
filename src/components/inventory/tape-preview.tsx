"use client";

// Превью наклейки на ленте Brother P-touch (спек 2026-10-07-ptouch-labels § 8): SVG в реальных
// пропорциях по той же геометрии `tapeLayout` и тому же QR (`qrPath(itemShortUrl)` версии
// `g.qr.version`), что и PDF, — превью не разойдётся с печатью. Длина — по всей пачке (`others`): в PDF она одна на
// все наклейки. Здесь же — короткая справка про мелкий QR на узкой ленте и подсказки печати.
import { useMemo } from "react";
import { useI18n } from "@/lib/i18n/context";
import { PTOUCH_MODELS, isPtouchModel, isTapeMm, smallQrModule } from "@/lib/inventory/ptouch-models";
import { itemShortUrl, qrPath } from "@/lib/inventory/qr";
import {
  ECC_RECOVERY_PCT,
  nameWidthPt,
  numberWidthPt,
  tapeLayout,
  tapeNameText,
  tapeQrSpec,
  type TapeLabelText,
} from "@/lib/inventory/tape-layout";
import type { InventoryLabelProfile } from "@/types/inventory";

const MM = 72 / 25.4;
/** Экранных пикселей на пункт: 2 — чуть крупнее реального размера (1 pt ≈ 1,33 px), цифры читаются. */
const PX_PER_PT = 2;
/** Межстрочный интервал — как в PDF (tape-pdf.tsx). */
const NUMBER_LH = 1.1;
const NAME_LH = 1.2;
/** Половина высоты прописных Noto Sans (≈ 0,714 em): базовая линия от центра строки. */
const HALF_CAP_EM = 0.357;
const NO_OTHERS: TapeLabelText[] = [];

function useNumber(maxFraction: number) {
  const { locale } = useI18n();
  return useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: maxFraction }), [locale, maxFraction]);
}

/** Одна строка подсказки «QR мелкий» + раскрывающееся «Почему?» с цифрами этой модели. */
export function NarrowTapeNote({ model, tape }: { model: string; tape: number }) {
  const { t, tf } = useI18n();
  const mmFmt = useNumber(2);
  const tapeFmt = useNumber(1);
  const small = smallQrModule(model, tape);
  if (!small) return null;
  // Уровень коррекции — тот, с которым PDF действительно напечатает QR на этой ленте.
  const spec = isPtouchModel(model) && isTapeMm(tape) ? tapeQrSpec(model, tape) : null;
  return (
    <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
      <p>{t("invLblNarrowTapeHint")}</p>
      <details className="mt-1">
        <summary className="cursor-pointer text-xs font-medium underline-offset-2 hover:underline">
          {t("invLblNarrowTapeWhy")}
        </summary>
        <p className="mt-1 text-xs">
          {tf("invLblNarrowTapeWhyText", {
            tape: tapeFmt.format(tape),
            dots: small.dots,
            mm: mmFmt.format(small.moduleMm),
            wideMm: mmFmt.format(small.wideMm),
          })}
          {spec ? ` ${tf("invLblNarrowTapeEcc", { pct: ECC_RECOVERY_PCT[spec.ecc] })}` : null}
        </p>
      </details>
    </div>
  );
}

/**
 * Подсказки печати PDF на ленту с компьютера: масштаб 100 %, автоотрезка, расход. С телефона
 * печатают картинкой через приложение Brother (`BrotherShare`), не AirPrint: тот пересчитывает
 * PDF, и QR не читается (живая проверка 07.10). Модель без связи с телефоном — только USB.
 */
export function TapeHints({ model }: { model: string }) {
  const { t } = useI18n();
  const usbOnly = isPtouchModel(model) && !PTOUCH_MODELS[model].phoneApp;
  return (
    <div className="space-y-1 rounded-xl bg-muted p-3 text-sm">
      <p className="font-medium">{t("invLblTapePrintHint")}</p>
      {usbOnly && <p className="text-xs text-muted-foreground">{t("invLblUsbOnly")}</p>}
    </div>
  );
}

export function TapePreview({
  profile,
  label,
  others = NO_OTHERS,
}: {
  profile: InventoryLabelProfile;
  label: { number: string; name: string; qrCode: string };
  /** Остальные наклейки пачки: длина ленты одна на всю пачку, по самой длинной. */
  others?: TapeLabelText[];
}) {
  const { t, tf } = useI18n();
  const tapeFmt = useNumber(1);
  const lenFmt = useNumber(0);
  const model = profile.model;
  const tape = profile.tape_mm;

  const g = useMemo(() => {
    if (!isPtouchModel(model) || !isTapeMm(tape)) return null;
    return tapeLayout(model, tape, [{ number: label.number, name: label.name }, ...others], profile.show_name);
  }, [model, tape, label.number, label.name, others, profile.show_name]);
  const version = g?.qr.version;
  const qr = useMemo(
    () => (version === undefined ? null : qrPath(itemShortUrl(label.qrCode), { version })),
    [label.qrCode, version],
  );

  if (!g || !qr) {
    return (
      <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300" role="alert">
        {t("invLblProfileUnsupported")}
      </p>
    );
  }

  const lines = g.text.numberLines[0];
  const numberFont = g.text.numberFontPt[0];
  const nameFont = g.text.nameFontPt;
  const name = nameFont === null ? "" : tapeNameText(label.name, g);
  const textHeight = lines.length * numberFont * NUMBER_LH + (name ? nameFont! * NAME_LH : 0);
  const textTop = g.text.bandTopPt + (g.text.bandHeightPt - textHeight) / 2;
  const baseline = (lineTop: number, font: number, lh: number) => lineTop + (font * lh) / 2 + font * HALF_CAP_EM;
  const caption = tf("invLblTapeCaption", {
    tape: tapeFmt.format(tape),
    length: lenFmt.format(g.lengthMm),
    qr: tapeFmt.format(g.qr.sizePt / MM),
  });

  return (
    <figure className="space-y-2">
      <div className="overflow-x-auto rounded-xl bg-muted/60 p-3">
        <svg
          viewBox={`0 0 ${g.pageWidthPt} ${g.pageHeightPt}`}
          width={g.pageWidthPt * PX_PER_PT}
          height={g.pageHeightPt * PX_PER_PT}
          className="mx-auto block h-auto max-w-full"
          role="img"
          aria-label={`${label.number} · ${caption}`}
        >
          <rect x={0} y={0} width={g.pageWidthPt} height={g.pageHeightPt} rx={1.5} fill="#fff" stroke="#a1a1aa" strokeWidth={0.4} />
          <g transform={`translate(${g.qr.xPt} ${g.qr.yPt}) scale(${g.qr.sizePt / qr.size})`}>
            <path d={qr.d} fill="#000" shapeRendering="crispEdges" />
          </g>
          <g fontFamily="'Noto Sans', ui-sans-serif, system-ui, sans-serif" fill="#000">
            {lines.map((line, i) => (
              <text
                key={i}
                x={g.text.xPt}
                y={baseline(textTop + i * numberFont * NUMBER_LH, numberFont, NUMBER_LH)}
                fontSize={numberFont}
                fontWeight={700}
                // Ширина — по метрикам Noto Sans, как в PDF: шрифт браузера шире или уже.
                textLength={numberWidthPt(line, numberFont)}
                lengthAdjust="spacingAndGlyphs"
              >
                {line}
              </text>
            ))}
            {name ? (
              <text
                x={g.text.xPt}
                y={baseline(textTop + lines.length * numberFont * NUMBER_LH, nameFont!, NAME_LH)}
                fontSize={nameFont!}
                textLength={nameWidthPt(name, nameFont!)}
                lengthAdjust="spacingAndGlyphs"
              >
                {name}
              </text>
            ) : null}
          </g>
        </svg>
      </div>
      <figcaption className="text-center text-sm text-muted-foreground">{caption}</figcaption>
      <NarrowTapeNote model={model} tape={tape} />
    </figure>
  );
}
