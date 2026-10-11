import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Копия воркера MapLibre для карты KEPgeo (см. maplibre-worker.test.ts):
    // минифицированный чужой код, линтить его — 1100 предупреждений впустую.
    "public/maplibre/**",
    // Нативная оболочка (Capacitor): свой package.json, сайт её не собирает.
    "mobile/**",
  ]),
]);

export default eslintConfig;
