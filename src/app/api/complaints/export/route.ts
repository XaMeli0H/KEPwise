import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { getComplaints } from "@/lib/complaints/query";

export async function GET() {
  const session = await getSessionContext();
  if (
    !session?.organization ||
    (!isAdmin(session) && !hasModuleAccess(session, "claims"))
  ) {
    return new Response("Forbidden", { status: 403 });
  }

  const rows = await getComplaints(session.organization.id);
  const header = [
    "Datum",
    "Sendung",
    "Fahrer",
    "Typ",
    "Beschreibung",
    "GLS-Status",
    "Interner Status",
    "Wert",
    "Ueberfaellig",
  ];
  const lines = [header.join(";")];
  for (const c of rows) {
    lines.push(
      [
        c.occurred_on,
        c.parcel_number,
        c.driverName,
        c.type,
        c.description.replace(/[\r\n;]+/g, " "),
        c.gls_status,
        c.internal_status,
        c.value.toFixed(2),
        c.overdue ? "1" : "0",
      ].join(";"),
    );
  }
  const csv = "﻿" + lines.join("\r\n");
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="complaints-report.csv"',
    },
  });
}
