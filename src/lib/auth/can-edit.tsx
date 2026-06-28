"use client";

import { createContext, useContext } from "react";

// Карта прав на редактирование по модулям (true = можно менять данные).
// Просмотр = ключа нет/false → клиентские компоненты прячут кнопки добавления/правки.
export type EditMap = {
  fleet?: boolean;
  fuel?: boolean;
  maintenance?: boolean;
  claims?: boolean;
  inspection?: boolean; // inspection OR fleet
  hr?: boolean; // персонал: hr OR fleet
  scheduling?: boolean; // расписание/отпуска: scheduling OR hr
  vehicleDocs?: boolean; // документы авто: fleet OR maintenance
};

const Ctx = createContext<EditMap>({});

export function CanEditProvider({ value, children }: { value: EditMap; children: React.ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useCanEdit(module: keyof EditMap): boolean {
  return Boolean(useContext(Ctx)[module]);
}
