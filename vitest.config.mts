import { configDefaults, defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  resolve: {
    tsconfigPaths: true,
    // `server-only` ставит сам Next (в сборке это метка RSC); в тестах — пустышка
    // из его же поставки, чтобы серверные модули гардов проверялись поведением.
    alias: { "server-only": "next/dist/compiled/server-only/empty.js" },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    globals: true,
    // Рабочие копии других сессий (Outpost, Claude) — свои тесты гоняют сами.
    exclude: [...configDefaults.exclude, ".worktrees/**", ".claude/worktrees/**"],
  },
});
