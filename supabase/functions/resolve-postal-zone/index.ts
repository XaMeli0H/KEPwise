import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const { postal_code: postalCode, country_code: countryCode = "DE" } =
      await req.json();

    if (!postalCode || typeof postalCode !== "string") {
      return new Response(JSON.stringify({ error: "postal_code required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const normalized = postalCode.trim().toUpperCase();
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const { data: cached } = await supabase
      .from("postal_zones")
      .select("geo_zone")
      .eq("postal_code", normalized)
      .maybeSingle();

    if (cached?.geo_zone) {
      return new Response(
        JSON.stringify({ postal_code: normalized, geo_zone: cached.geo_zone }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const query = encodeURIComponent(`${normalized}, ${countryCode}`);
    const nominatimRes = await fetch(
      `https://nominatim.openstreetmap.org/search?postalcode=${query}&country=${countryCode}&format=json&limit=1`,
      {
        headers: {
          "User-Agent": "KEPwise/1.0 (fleet-management)",
        },
      },
    );

    if (!nominatimRes.ok) {
      return new Response(
        JSON.stringify({ error: "Geocoding unavailable", postal_code: normalized }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const results = await nominatimRes.json();
    const first = results[0];
    const geoZone =
      first?.address?.city ||
      first?.address?.town ||
      first?.address?.village ||
      first?.address?.state ||
      first?.display_name?.split(",")[0] ||
      null;

    if (geoZone) {
      await supabase.from("postal_zones").upsert({
        postal_code: normalized,
        geo_zone: geoZone,
        country_code: countryCode,
        resolved_at: new Date().toISOString(),
      });
    }

    return new Response(
      JSON.stringify({ postal_code: normalized, geo_zone: geoZone }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (error) {
    return new Response(JSON.stringify({ error: String(error) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
