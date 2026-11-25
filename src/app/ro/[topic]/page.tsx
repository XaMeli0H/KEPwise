// Страницы под запросы на румынском: /ro/<тема> (спек 2026-11-25-site-topic-pages).
// Тексты и список тем — `src/lib/landing/topics`.
//
// Неизвестная тема — 404, и даёт его ТОЛЬКО `notFound()` ниже: не убирать.
// `generateStaticParams` с `dynamicParams = false` здесь не помогли бы: корневой
// layout читает куки, поэтому маршрут не собирается заранее и та проверка не
// срабатывает (ревью 25.11, по исходникам Next 16.4). Страница рисуется на запрос.
//
// Сегмент стоит под статическим каталогом языка, а не в корне, поэтому не ловит
// чужие адреса и не задевает правило линтера о внутренних ссылках.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TopicPageView } from "@/components/landing/topic-page";
import { topicMetadata } from "@/lib/landing/metadata";
import { topicFor } from "@/lib/landing/topics";

const LOCALE = "ro";

type Props = { params: Promise<{ topic: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = topicFor(LOCALE, (await params).topic);
  return page ? topicMetadata(page) : {};
}

export default async function TopicRoute({ params }: Props) {
  const page = topicFor(LOCALE, (await params).topic);
  if (!page) notFound();
  return <TopicPageView page={page} />;
}
