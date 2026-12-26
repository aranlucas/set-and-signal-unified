// Runs the Worker for the verify skill, with the issuer from cmd/opengym-api/verify_test.go.
// Portless picks the port and sets PORT and PORTLESS_URL, the public origin.
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";
import { z } from "zod";
import { outside } from "./outside.ts";

const env = z
  .object({
    VERIFY_STATE: z.string().min(1),
    ISSUER: z.url(),
    PORT: z.string().min(1),
    PORTLESS_URL: z.url(),
  })
  .parse(process.env);

export default defineConfig({
  // Vite allows one dev server per cache folder.
  cacheDir: join(env.VERIFY_STATE, "vite"),
  plugins: [
    outside(),
    cloudflare({
      persistState: { path: env.VERIFY_STATE },
      // Servers that start together race for the default inspector port.
      inspectorPort: false,
      types: { generate: false },
      config: (loaded) => ({
        ...loaded,
        worker: {
          ...loaded.worker,
          entrypoint: fileURLToPath(new URL("worker.ts", import.meta.url)),
          env: {
            ...loaded.worker.env,
            PUBLIC_URL: { type: "text", value: env.PORTLESS_URL },
            AUTH_ISSUER: { type: "text", value: env.ISSUER },
            AUTH: { type: "worker", worker: "garmin-mcp", exportName: "GarminTokens" },
            GARMIN_PUSH_TOKEN: { type: "text", value: "verify-only-push-credential-0123456789" },
            VERIFY_OUTSIDE: { type: "text", value: `http://127.0.0.1:${env.PORT}/outside` },
          },
        },
      }),
    }),
  ],
});
