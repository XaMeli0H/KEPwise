// Impressum (Anbieterkennzeichnung nach § 5 DDG, früher § 5 TMG) — Pflicht für gewerbliche
// Websites in DE. ЧЕРНОВИК: заполнить реальные реквизиты <…>. Публичная страница.
import { AppIcon } from "@/components/ui/app-icon";

export const metadata = {
  title: "Impressum — KEPwise",
  description: "Impressum und Anbieterkennzeichnung der KEPwise-Plattform.",
  alternates: { canonical: "/impressum" },
};

export default function ImpressumPage() {
  return (
    <main className="mx-auto max-w-2xl px-4 py-10 text-sm leading-relaxed text-foreground">
      <h1 className="mb-2 text-2xl font-semibold">Impressum</h1>
      <p className="mb-6 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
        <AppIcon name="warn" className="inline size-3.5 -translate-y-px" /> Entwurf — reale Angaben einsetzen (§ 5 DDG). Bei Unsicherheit prüfen lassen.
      </p>

      <h2 className="mt-4 mb-1 text-base font-semibold">Angaben gemäß § 5 DDG</h2>
      <p>
        &lt;Firma / Inhaber&gt;
        <br />
        &lt;Straße, Hausnr.&gt;
        <br />
        &lt;PLZ, Ort&gt;
        <br />
        &lt;Land&gt;
      </p>

      <h2 className="mt-4 mb-1 text-base font-semibold">Vertreten durch</h2>
      <p>&lt;Name des/der Vertretungsberechtigten&gt;</p>

      <h2 className="mt-4 mb-1 text-base font-semibold">Kontakt</h2>
      <p>
        Telefon: &lt;…&gt;
        <br />
        E-Mail: &lt;…&gt;
      </p>

      <h2 className="mt-4 mb-1 text-base font-semibold">Registereintrag (falls vorhanden)</h2>
      <p>
        Registergericht: &lt;…&gt;, Registernummer: &lt;HRB …&gt;
        <br />
        Umsatzsteuer-ID (§ 27a UStG): &lt;DE…&gt;
      </p>

      <h2 className="mt-4 mb-1 text-base font-semibold">Verantwortlich für den Inhalt</h2>
      <p>&lt;Name, Anschrift&gt;</p>

      <h2 className="mt-4 mb-1 text-base font-semibold">EU-Streitschlichtung</h2>
      <p>
        Plattform der EU-Kommission zur Online-Streitbeilegung (OS):
        https://ec.europa.eu/consumers/odr/. Wir sind nicht verpflichtet und nicht bereit, an einem
        Streitbeilegungsverfahren vor einer Verbraucherschlichtungsstelle teilzunehmen. &lt;ggf.
        anpassen&gt;
      </p>
    </main>
  );
}
