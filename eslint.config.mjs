import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import i18next from "eslint-plugin-i18next";

// Текст в JSX, который переводить НЕ надо. Всё остальное — только через t().
//  • строка без единой буквы: значки и разделители («✓», «·», «—»), а также Σ и Δ;
//  • единицы, марки и немецкие термины, которые по docs/i18n-glossary.md не
//    переводятся (Auftraggeber, Impressum…), — в любом сочетании со знаками.
// Новое слово сюда — только если оно одинаково на всех шести языках.
const NOT_TRANSLATABLE =
  /^(?:[^\p{L}]|[ΣΔ]|(?<!\p{L})(?:km|m|t|p95|N[123]|M1|KEPwise|KEPgeo|Excel|App Store|Windows|BNetzA|PQ-KEP|Auftraggeber|Handelsregister|Impressum|PostG|FLEX|flex|chat)(?!\p{L}))*$/u;

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Захардкоженный текст в JSX ловит линтер, а не память ревьюера (до 21.11.2026 —
  // только агент i18n-parity, то есть когда его позвали). Паритет ключей по-прежнему
  // держит messages.test.ts; здесь — «строка мимо словаря».
  {
    files: ["src/**/*.tsx"],
    ignores: [
      "**/*.test.tsx",
      // Юридические страницы — немецкие по замыслу (право ФРГ, один язык оригинала).
      "src/app/impressum/**",
      "src/app/datenschutz/**",
      "src/app/nutzungsbedingungen/**",
      "src/app/legal/**",
      // Немецкие документы на печать и в PDF: Personalfragebogen, Unfallbericht,
      // досье, стенной план недели, месячный лист курьеров.
      "src/lib/reports/**",
      "src/lib/tourenplanung/courier-month-pdf.tsx",
      "src/components/tourenplanung/wall-sheet.tsx",
      // Картинка для соцсетей: немецкий слоган, не интерфейс.
      "src/app/opengraph-image.tsx",
    ],
    plugins: { i18next },
    rules: {
      "i18next/no-literal-string": [
        "error",
        {
          mode: "jsx-text-only",
          message: "Текст в JSX мимо словаря: добавь ключ через `npm run i18n:add` и выведи через t().",
          words: {
            exclude: ["[0-9!-/:-@[-`{-~]+", "[A-Z_-]+", /^\p{Emoji}+$/u, NOT_TRANSLATABLE],
          },
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Нативная оболочка (Capacitor): свой package.json, сайт её не собирает.
    "mobile/**",
    // Оболочка для Windows (Tauri): свой package.json и Rust-проект.
    "desktop/**",
    // Рабочие копии агентов и файлы секретов: кода сайта там нет, а песочница агента их
    // читать не даёт — без исключения `npm run lint` падает до проверки (решение №510).
    ".claude/worktrees/**",
    ".worktrees/**",
    ".env*",
  ]),
]);

export default eslintConfig;
