"use client";

// Слот дополнительных действий панели массового выбора (BulkMoveBar).
//
// Зачем контекст: страницы, которые отдают спискам `bulk` (автопарк и сотрудники),
// — серверные компоненты, а `onRun` — функция, через границу сервер/клиент её не
// передать. «Связанные фирмы» добавляют «Передать пачкой» через этот провайдер,
// не правя сами списки: оборачивают список в `BulkExtraActionsProvider`, списки
// читают `useBulkExtraActions(kind)` и отдают результат в панель.
// Панель существует только когда у списка есть `bulk` (админ, 2+ локации, не в
// режиме «Все локации») — вне этих условий кнопки слота не появятся.
import { createContext, useContext, type ReactNode } from "react";
import type { BulkKind } from "@/lib/locations/bulk";

export type BulkExtraAction = { key: string; label: string; onRun: (ids: string[]) => void };

const Ctx = createContext<Partial<Record<BulkKind, BulkExtraAction[]>>>({});

export function BulkExtraActionsProvider({
  actions,
  children,
}: {
  actions: Partial<Record<BulkKind, BulkExtraAction[]>>;
  children: ReactNode;
}) {
  return <Ctx.Provider value={actions}>{children}</Ctx.Provider>;
}

export function useBulkExtraActions(kind: BulkKind): BulkExtraAction[] | undefined {
  return useContext(Ctx)[kind];
}
