// Заглушка блока дашборда на время стрима (Suspense): та же карточка без содержимого.
export function BlockSkeleton({ h }: { h: string }) {
  return <div aria-hidden="true" className={`animate-pulse rounded-2xl bg-card shadow-sm ${h}`} />;
}
