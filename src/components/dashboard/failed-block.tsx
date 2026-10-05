// Отказ одного блока дашборда не роняет страницу: на его месте — карточка с
// заголовком блока и короткой строкой. Без заголовка «Блок не загрузился» не
// говорил, КАКОЙ (QA 05.10): у дашборда их пять-шесть.
export function FailedBlock({ title, text }: { title: string; text: string }) {
  return (
    <section data-testid="dash-failed" className="space-y-1 rounded-2xl bg-card p-4 shadow-sm">
      <h3 className="text-sm font-semibold">{title}</h3>
      <p className="text-sm text-muted-foreground">{text}</p>
    </section>
  );
}
