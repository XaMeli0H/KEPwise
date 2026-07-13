// Перемонтируется на каждый переход (в отличие от layout) — контент страницы
// «проявляется» (fade + подъём, CSS .page-in) вместо резкого появления.
export default function Template({ children }: { children: React.ReactNode }) {
  return <div className="page-in">{children}</div>;
}
