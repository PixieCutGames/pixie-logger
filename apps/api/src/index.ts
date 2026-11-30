import { Hono } from "hono";
import { CONTRACT_VERSION, errorResponse } from "@pixie-logger/shared";
import { requireAccess } from "./lib/access";
import { runCleanup } from "./lib/cleanup";
import { admin } from "./routes/admin";
import { ingest } from "./routes/ingest";

const app = new Hono<{ Bindings: CloudflareBindings }>();

app.get("/v1/health", (c) => {
  return c.json({ ok: true, contract: CONTRACT_VERSION });
});

app.route("/v1/logs", ingest);

// Every /v1/admin/* route requires Cloudflare Access (Phase 4).
app.use("/v1/admin/*", requireAccess());
app.route("/v1/admin", admin);

// Never expose err.message or the stack; the real error goes to the Worker log only.
app.onError((err, c) => {
  console.error("Unhandled error", err);
  return c.json(errorResponse("internal_error", "Internal error"), 500);
});

export default {
  fetch: app.fetch,
  // Cron trigger (wrangler.jsonc "triggers"): nightly cleanup of old logs.
  scheduled(_controller, env, ctx) {
    ctx.waitUntil(runCleanup(env));
  },
} satisfies ExportedHandler<CloudflareBindings>;
