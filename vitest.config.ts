import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts", "harness/**/*.test.ts", "packages/**/*.test.ts"],
    exclude: ["node_modules", "dist", "fixtures/**"],
    environment: "node",
  },
});
