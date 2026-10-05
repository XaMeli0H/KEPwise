"use client";

// Карточки «Требует внимания» и списка для серверных дашбордов. Функцию
// `moreLabel(n)` сервер передать клиентскому компоненту не может (RSC
// сериализует только данные), поэтому «Ещё N» и «Свернуть» берём здесь из
// словаря оболочки (`useI18n`), а заголовки и строки приходят готовыми.
import { useI18n } from "@/lib/i18n/context";
import type { AttentionGroup } from "@/lib/dashboard/attention";
import { AttentionCard } from "./attention-card";
import { ListCard } from "./list-card";

export function DashAttentionCard({
  title,
  groups,
  okText,
  hiddenText,
}: {
  title: string;
  groups: AttentionGroup[];
  okText: string;
  hiddenText?: string;
}) {
  const { t, tf } = useI18n();
  return (
    <AttentionCard
      title={title}
      groups={groups}
      okText={okText}
      moreLabel={(n) => tf("dashMore", { n })}
      lessLabel={t("dashLess")}
      hiddenText={hiddenText}
    />
  );
}

export function DashListCard({
  title,
  lines,
  emptyText,
  limit,
  note,
}: {
  title: string;
  lines: { text: string; href?: string }[];
  emptyText: string;
  limit?: number;
  note?: string;
}) {
  const { t, tf } = useI18n();
  return (
    <ListCard
      title={title}
      lines={lines}
      emptyText={emptyText}
      limit={limit}
      note={note}
      moreLabel={(n) => tf("dashMore", { n })}
      lessLabel={t("dashLess")}
    />
  );
}
