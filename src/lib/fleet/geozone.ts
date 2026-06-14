export async function resolvePostalZone(
  postalCode: string,
  countryCode = "DE",
): Promise<string | null> {
  const normalized = postalCode.trim().toUpperCase();
  if (!normalized) return null;

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!supabaseUrl) return null;

  try {
    const res = await fetch(`${supabaseUrl}/functions/v1/resolve-postal-zone`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY}`,
      },
      body: JSON.stringify({
        postal_code: normalized,
        country_code: countryCode,
      }),
    });

    if (!res.ok) return null;
    const data = await res.json();
    return data.geo_zone ?? null;
  } catch {
    return null;
  }
}
