import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['test/unit/**/*.test.js'],
    environment: 'node',
    coverage: {
      provider: 'v8',
      include: ['extension/src/lib/**/*.js'],
      exclude: ['extension/src/lib/links.js', 'extension/src/lib/render.js'],
      thresholds: { lines: 90, functions: 90, branches: 85, statements: 90 },
      reporter: ['text', 'json-summary'],
    },
  },
});
