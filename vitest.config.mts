import { defineConfig } from "vitest/config";

export default defineConfig({
  // Resolve os imports com "@/" pelo tsconfig, como no Next.
  resolve: { tsconfigPaths: true },
});
