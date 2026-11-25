// Impressum (Anbieterkennzeichnung nach § 5 DDG, früher § 5 TMG). Публичная страница.
// Обновлено 2026-10-19: плашка «Entwurf» и плейсхолдеры убраны, указан реальный оператор
// (частное лицо, без фирмы, реестра и USt-ID; телефона нет). Абзац о платформе ОС ЕС
// удалён — платформа закрыта 20.07.2025.
// 2026-11-24 (решение владельца №5): фраза «в пилотной фазе бесплатно» убрана — главная
// обещает платный договор с 30 днями на выход, два разных условия на одном сайте быть не
// должно. Условия живут в одном месте: Nutzungsbedingungen, раздел 3.

import type { Metadata } from "next";
import { publicPageMetadata } from "@/lib/landing/metadata";

export const metadata: Metadata = publicPageMetadata({
  title: "Impressum — KEPwise",
  description:
    "Impressum und Anbieterkennzeichnung der KEPwise-Plattform.",
  path: "/impressum",
});

export default function ImpressumPage() {
  return (
    <main className="mx-auto max-w-2xl px-4 py-10 text-sm leading-relaxed text-foreground">
      <h1 className="mb-6 text-2xl font-semibold">Impressum</h1>

      <h2 className="mt-4 mb-1 text-base font-semibold">Angaben gemäß § 5 DDG</h2>
      <p>
        Ruslan Babenko
        <br />
        Am Kirschgarten 3
        <br />
        15732 Schulzendorf
        <br />
        Deutschland
      </p>

      <h2 className="mt-4 mb-1 text-base font-semibold">Kontakt</h2>
      <p>
        E-Mail:{" "}
        <a href="mailto:admin@kepwise.de" className="underline">
          admin@kepwise.de
        </a>
      </p>

      <h2 className="mt-4 mb-1 text-base font-semibold">
        Verantwortlich für den Inhalt nach § 18 Abs. 2 MStV
      </h2>
      <p>
        Ruslan Babenko
        <br />
        Am Kirschgarten 3
        <br />
        15732 Schulzendorf
      </p>

      <h2 className="mt-4 mb-1 text-base font-semibold">Hinweis zum Angebot</h2>
      <p>
        KEPwise ist eine Anwendung für Unternehmen (KEP-Subunternehmer) und deren Beschäftigte.
        Zugänge werden ausschließlich durch den Administrator des jeweiligen Kundenunternehmens
        eingerichtet; eine öffentliche Registrierung gibt es nicht. Die Nutzung ist
        entgeltlich; Vertrag, Entgelt und Laufzeit regeln die{" "}
        <a href="/nutzungsbedingungen" className="underline">
          Nutzungsbedingungen
        </a>
        .
      </p>

      <h2 className="mt-4 mb-1 text-base font-semibold">Streitbeilegung</h2>
      <p>
        Der Betreiber ist nicht verpflichtet und nicht bereit, an einem Streitbeilegungsverfahren
        vor einer Verbraucherschlichtungsstelle teilzunehmen (§ 36 VSBG).
      </p>

      <h2 className="mt-4 mb-1 text-base font-semibold">Datenschutz</h2>
      <p>
        Informationen zur Verarbeitung personenbezogener Daten finden Sie in der{" "}
        <a href="/datenschutz" className="underline">
          Datenschutzerklärung
        </a>
        .
      </p>
    </main>
  );
}
