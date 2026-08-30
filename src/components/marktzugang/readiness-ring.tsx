// src/components/marktzugang/readiness-ring.tsx — кольцо готовности (без JS, чистый CSS
// conic-gradient); цвет по проценту (см. computeReadiness/percent).
export function ReadinessRing({ percent, label }: { percent: number; label: string }) {
  const hue = percent >= 90 ? "var(--success)" : percent >= 60 ? "var(--warning)" : "var(--danger)";
  return (
    <div
      className="grid size-24 shrink-0 place-items-center rounded-full"
      style={{ background: `conic-gradient(${hue} ${percent}%, var(--muted) ${percent}% 100%)` }}
      role="img"
      aria-label={`${label}: ${percent}%`}
    >
      <div className="grid size-[4.5rem] place-items-center rounded-full bg-card text-center">
        <span className="text-xl font-bold tabular-nums">{percent}%</span>
      </div>
    </div>
  );
}
