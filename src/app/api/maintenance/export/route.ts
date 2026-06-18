import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { getRepairs } from "@/lib/maintenance/query";

export async function GET() {
  const session = await getSessionContext();
  if (
    !session?.organization ||
    (!isAdmin(session) && !hasModuleAccess(session, "maintenance"))
  ) {
    return new Response("Forbidden", { status: 403 });
  }

  const repairs = await getRepairs(session.organization.id);
  const header = [
    "Fahrzeug",
    "Datum",
    "Defekt",
    "Schwere",
    "Extern",
    "Werkstatt",
    "Garantie",
    "Status",
    "Arbeit",
    "Teile",
    "Gesamt",
    "Rechnungsnr.",
  ];
  const lines = [header.join(";")];
  for (const r of repairs) {
    lines.push(
      [
        r.fleetNumber,
        r.occurred_on,
        r.description.replace(/[\r\n;]+/g, " "),
        r.severity,
        r.is_external ? "1" : "0",
        r.service_name,
        r.under_warranty ? "1" : "0",
        r.status,
        r.labor_cost.toFixed(2),
        r.partsCost.toFixed(2),
        r.total.toFixed(2),
        r.invoice_number,
      ].join(";"),
    );
  }
  const csv = "﻿" + lines.join("\r\n");
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="maintenance-report.csv"',
    },
  });
}
