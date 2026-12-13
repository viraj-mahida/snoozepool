import { defineConfig } from "vitest/config";

export default defineConfig({
  envDir: false,
  test: {
    environment: "edge-runtime",
    include: ["convex/**/*.convex.test.ts"],
  },
});
