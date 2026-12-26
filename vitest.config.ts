import os from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  oxc: { jsx: { runtime: "automatic", importSource: "hono/jsx" } },
  test: {
    include: ["test/**/*.test.ts"],
    fileParallelism: false,
    globalSetup: ["test/setup.ts"],
    env: {
      TZ: "Europe/London",
      LEDGER_TZ: "Europe/London",
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://localhost:5432/ledger_test",
      LEDGER_FILES_DIR: path.join(os.tmpdir(), "ledger-test-files"),
      LEDGER_MAX_UPLOAD_MB: "1",
    },
  },
});
