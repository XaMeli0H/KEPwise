// src/lib/fleet/vehicle-catalog.ts
//
// Каталог современных фургонов категории B (N1, ≤ 3.5 т), продающихся в Германии,
// + электрические версии. Нужен для каскадных списков в форме добавления авто
// (марка → модель → поколение/рестайлинг), чтобы избежать опечаток и привязать год
// к реальному поколению.
//
// Данные локаль-нейтральные: имена марок/моделей универсальны, поколение
// показывается как заводской код + диапазон годов («W907 · 2018–…»), без слов на
// конкретном языке (см. generationLabel ниже).
//
// Не претендует на 100% полноту по месяцам рестайлингов — задача дать корректный
// выбор и разумный диапазон годов. Дополняется по мере появления новых моделей.

import type { VehicleFuelType } from "@/types/database";

export interface VehicleGeneration {
  /** Заводской код поколения, если есть (W907, T6.1, SY…). Универсален. */
  code?: string;
  /** Год начала выпуска поколения/рестайлинга. */
  from: number;
  /** Год окончания; null — выпускается сейчас. */
  to: number | null;
}

export interface CatalogModel {
  name: string;
  /** Тип топлива по умолчанию для модели (электро-версии → electric). */
  fuel: VehicleFuelType;
  generations: VehicleGeneration[];
}

export interface CatalogMake {
  name: string;
  models: CatalogModel[];
}

// Сокращения для краткости таблицы ниже.
const D: VehicleFuelType = "diesel";
const E: VehicleFuelType = "electric";
const g = (from: number, to: number | null, code?: string): VehicleGeneration => ({
  from,
  to,
  code,
});

export const VEHICLE_CATALOG: CatalogMake[] = [
  {
    name: "Mercedes-Benz",
    models: [
      { name: "Sprinter", fuel: D, generations: [g(2018, null, "VS30 / W907"), g(2013, 2018, "W906 рест."), g(2006, 2013, "W906")] },
      { name: "eSprinter", fuel: E, generations: [g(2023, null, "W910"), g(2020, 2023)] },
      { name: "Vito", fuel: D, generations: [g(2020, null, "W447 рест."), g(2014, 2020, "W447")] },
      { name: "eVito", fuel: E, generations: [g(2020, null)] },
      { name: "Citan", fuel: D, generations: [g(2021, null, "W420"), g(2012, 2021, "W415")] },
      { name: "eCitan", fuel: E, generations: [g(2022, null)] },
    ],
  },
  {
    name: "Volkswagen",
    models: [
      { name: "Crafter", fuel: D, generations: [g(2017, null, "SY"), g(2006, 2016, "2E")] },
      { name: "e-Crafter", fuel: E, generations: [g(2018, null)] },
      { name: "Transporter", fuel: D, generations: [g(2024, null, "T7"), g(2019, 2024, "T6.1"), g(2015, 2019, "T6"), g(2003, 2015, "T5")] },
      { name: "Caddy", fuel: D, generations: [g(2020, null, "5"), g(2015, 2020, "4")] },
      { name: "ID. Buzz Cargo", fuel: E, generations: [g(2022, null)] },
    ],
  },
  {
    name: "Ford",
    models: [
      { name: "Transit", fuel: D, generations: [g(2023, null, "рест. 2"), g(2019, 2023, "рест. 1"), g(2014, 2019)] },
      { name: "Transit Custom", fuel: D, generations: [g(2023, null, "2"), g(2018, 2023, "1 рест."), g(2012, 2018, "1")] },
      { name: "Transit Connect", fuel: D, generations: [g(2018, null), g(2013, 2018)] },
      { name: "Transit Courier", fuel: D, generations: [g(2024, null, "2"), g(2014, 2023, "1")] },
      { name: "E-Transit", fuel: E, generations: [g(2022, null)] },
      { name: "E-Transit Custom", fuel: E, generations: [g(2024, null)] },
    ],
  },
  {
    name: "Fiat",
    models: [
      { name: "Ducato", fuel: D, generations: [g(2021, null, "серия 9"), g(2014, 2021, "серия 8"), g(2006, 2014, "X250")] },
      { name: "E-Ducato", fuel: E, generations: [g(2024, null), g(2020, 2024)] },
      { name: "Scudo", fuel: D, generations: [g(2022, null)] },
      { name: "E-Scudo", fuel: E, generations: [g(2022, null)] },
      { name: "Doblò", fuel: D, generations: [g(2022, null, "3"), g(2010, 2022, "2")] },
      { name: "E-Doblò", fuel: E, generations: [g(2022, null)] },
      { name: "Talento", fuel: D, generations: [g(2016, 2021)] },
    ],
  },
  {
    name: "Renault",
    models: [
      { name: "Master", fuel: D, generations: [g(2024, null, "4"), g(2019, 2024, "3 рест. 2"), g(2014, 2019, "3 рест. 1"), g(2010, 2014, "3")] },
      { name: "Master E-Tech", fuel: E, generations: [g(2024, null), g(2020, 2024, "Z.E.")] },
      { name: "Trafic", fuel: D, generations: [g(2019, null, "3 рест."), g(2014, 2019, "3")] },
      { name: "Trafic E-Tech", fuel: E, generations: [g(2023, null)] },
      { name: "Kangoo", fuel: D, generations: [g(2021, null, "3"), g(2008, 2021, "2")] },
      { name: "Kangoo E-Tech", fuel: E, generations: [g(2022, null)] },
    ],
  },
  {
    name: "Peugeot",
    models: [
      { name: "Boxer", fuel: D, generations: [g(2014, null, "рест."), g(2006, 2014)] },
      { name: "e-Boxer", fuel: E, generations: [g(2024, null)] },
      { name: "Expert", fuel: D, generations: [g(2016, null, "3")] },
      { name: "e-Expert", fuel: E, generations: [g(2020, null)] },
      { name: "Partner", fuel: D, generations: [g(2018, null, "3")] },
      { name: "e-Partner", fuel: E, generations: [g(2021, null)] },
    ],
  },
  {
    name: "Citroën",
    models: [
      { name: "Jumper", fuel: D, generations: [g(2014, null, "рест."), g(2006, 2014)] },
      { name: "ë-Jumper", fuel: E, generations: [g(2024, null)] },
      { name: "Jumpy", fuel: D, generations: [g(2016, null, "3")] },
      { name: "ë-Jumpy", fuel: E, generations: [g(2020, null)] },
      { name: "Berlingo", fuel: D, generations: [g(2018, null, "3")] },
      { name: "ë-Berlingo", fuel: E, generations: [g(2021, null)] },
    ],
  },
  {
    name: "Opel",
    models: [
      { name: "Movano", fuel: D, generations: [g(2021, null, "C"), g(2010, 2021, "B")] },
      { name: "Movano Electric", fuel: E, generations: [g(2021, null)] },
      { name: "Vivaro", fuel: D, generations: [g(2019, null, "C")] },
      { name: "Vivaro-e", fuel: E, generations: [g(2020, null)] },
      { name: "Combo", fuel: D, generations: [g(2018, null, "E")] },
      { name: "Combo-e", fuel: E, generations: [g(2021, null)] },
    ],
  },
  {
    name: "MAN",
    models: [
      { name: "TGE", fuel: D, generations: [g(2017, null)] },
      { name: "eTGE", fuel: E, generations: [g(2018, null)] },
    ],
  },
  {
    name: "Iveco",
    models: [
      { name: "Daily", fuel: D, generations: [g(2019, null, "рест."), g(2014, 2019)] },
      { name: "eDaily", fuel: E, generations: [g(2022, null)] },
    ],
  },
  {
    name: "Toyota",
    models: [
      { name: "Proace", fuel: D, generations: [g(2016, null)] },
      { name: "Proace Electric", fuel: E, generations: [g(2021, null)] },
      { name: "Proace City", fuel: D, generations: [g(2019, null)] },
      { name: "Proace City Electric", fuel: E, generations: [g(2021, null)] },
    ],
  },
  {
    name: "Nissan",
    models: [
      { name: "Primastar", fuel: D, generations: [g(2021, null)] },
      { name: "Townstar", fuel: D, generations: [g(2021, null)] },
      { name: "Townstar EV", fuel: E, generations: [g(2022, null)] },
      { name: "Interstar", fuel: D, generations: [g(2024, null)] },
      { name: "NV400", fuel: D, generations: [g(2011, 2021)] },
    ],
  },
  {
    name: "Maxus",
    models: [
      { name: "eDeliver 3", fuel: E, generations: [g(2020, null)] },
      { name: "eDeliver 9", fuel: E, generations: [g(2020, null)] },
      { name: "Deliver 9", fuel: D, generations: [g(2020, null)] },
    ],
  },
];

/** Список марок (отсортирован). */
export function listMakes(): string[] {
  return VEHICLE_CATALOG.map((m) => m.name);
}

export function findMake(make: string): CatalogMake | undefined {
  return VEHICLE_CATALOG.find((m) => m.name === make);
}

export function modelsForMake(make: string): CatalogModel[] {
  return findMake(make)?.models ?? [];
}

export function findModel(make: string, model: string): CatalogModel | undefined {
  return modelsForMake(make).find((m) => m.name === model);
}

export function generationsFor(make: string, model: string): VehicleGeneration[] {
  return findModel(make, model)?.generations ?? [];
}

/** Локаль-нейтральная подпись поколения: «W907 · 2018–…» / «2014–2021». */
export function generationLabel(gen: VehicleGeneration): string {
  const range = `${gen.from}–${gen.to ?? "…"}`;
  return gen.code ? `${gen.code} · ${range}` : range;
}
