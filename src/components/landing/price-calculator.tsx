"use client";

import { useState } from "react";
import type { LandingCopy } from "@/lib/landing/copy";

// ФОРМУЛА-ЗАГЛУШКА (прайсинг ещё обсуждается): базовая плата + за машину.
// Менять здесь — калькулятор и подпись пересчитаются сами.
const BASE_EUR = 29;
const PER_VEHICLE_EUR = 20;
// Сегмент «ab 5 Fahrzeugen» — как в hero и подзаголовке блока цены.
const MIN_VEHICLES = 5;
const MAX_SLIDER = 100;

export function priceFor(vehicles: number): number {
  return BASE_EUR + vehicles * PER_VEHICLE_EUR;
}

export function PriceCalculator({
  t,
  contactEmail,
}: {
  t: LandingCopy["pricing"];
  contactEmail: string;
}) {
  const [count, setCount] = useState(8);
  const [showHint, setShowHint] = useState(false);
  const overSlider = count > MAX_SLIDER;

  function update(raw: number) {
    if (Number.isNaN(raw)) return;
    setCount(Math.min(999, Math.max(MIN_VEHICLES, Math.round(raw))));
  }

  return (
    <div className="mx-auto max-w-xl rounded-3xl bg-white p-6 shadow-xl shadow-slate-900/5 ring-1 ring-slate-200 sm:p-8">
      <label htmlFor="fleet-size" className="block text-sm font-semibold text-slate-700">
        {t.sliderLabel}
      </label>
      <div className="mt-4 flex items-center gap-4">
        <input
          id="fleet-size"
          type="range"
          min={MIN_VEHICLES}
          max={MAX_SLIDER}
          value={Math.min(count, MAX_SLIDER)}
          onChange={(e) => update(e.target.valueAsNumber)}
          className="h-2 w-full cursor-pointer accent-[#2563eb]"
        />
        <div className="flex shrink-0 items-center gap-2">
          <label htmlFor="fleet-size-input" className="sr-only">
            {t.inputLabel}
          </label>
          <input
            id="fleet-size-input"
            type="number"
            min={MIN_VEHICLES}
            max={999}
            value={count}
            onChange={(e) => update(e.target.valueAsNumber)}
            className="w-20 rounded-xl border border-slate-300 px-3 py-2 text-center text-lg font-bold text-slate-900 [font-variant-numeric:tabular-nums] focus:border-[#2563eb] focus:outline-none"
          />
          <span className="text-sm text-slate-500">{t.vehicles}</span>
        </div>
      </div>
      <p className="mt-1.5 text-xs text-slate-400">{t.inputLabel} ↑</p>

      <div className="mt-6 rounded-2xl bg-slate-50 p-5 text-center">
        {overSlider ? (
          <p className="text-base font-semibold text-slate-800">{t.bigFleet}</p>
        ) : (
          <>
            <p className="text-4xl font-extrabold tracking-tight text-slate-900 [font-variant-numeric:tabular-nums]">
              {priceFor(count)} <span className="text-lg font-semibold text-slate-500">{t.perMonth}</span>
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {t.allIn} · {t.vatNote}
            </p>
            <p className="mt-1 text-xs text-slate-400">{t.introNote}</p>
          </>
        )}
      </div>

      <button
        type="button"
        onClick={() => setShowHint(true)}
        className="mt-6 w-full rounded-full bg-[#2563eb] px-7 py-3.5 text-base font-semibold text-white shadow-lg shadow-blue-600/25 hover:bg-[#1d4ed8]"
      >
        {overSlider ? t.contactCta : t.cta}
      </button>

      {(showHint || overSlider) && (
        <p className="mt-4 text-center text-sm text-slate-600">
          {t.ctaHint}{" "}
          <a href={`mailto:${contactEmail}`} className="font-semibold text-[#1d4ed8] underline">
            {contactEmail}
          </a>
        </p>
      )}
    </div>
  );
}
