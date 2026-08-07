import "dotenv/config";

process.env.TZ = process.env.APP_TIMEZONE || "Asia/Colombo";

import express, { type Request, Response, NextFunction } from "express";
import { registerRoutes } from "./routes";
import { serveStatic } from "./static";
import { createServer } from "http";
import { ZodError } from "zod";
import { AttendanceError } from "./attendance";
import { pool } from "./db";

const app = express();
const httpServer = createServer(app);
app.disable("x-powered-by");

if (process.env.TRUST_PROXY) {
  const numericValue = Number(process.env.TRUST_PROXY);
  app.set("trust proxy", Number.isFinite(numericValue) ? numericValue : process.env.TRUST_PROXY);
}

declare module "http" {
  interface IncomingMessage {
    rawBody: unknown;
    attendanceReceivedAt?: Date;
  }
}

// Capture request arrival before session/database middleware. Attendance action
// routes use this timestamp so a slow session-store or database lookup cannot
// move an employee's recorded click time forward.
app.use((req, _res, next) => {
  req.attendanceReceivedAt = new Date();
  next();
});

app.use(
  express.json({
    limit: "1mb",
    verify: (req, _res, buffer) => {
      req.rawBody = buffer;
    },
  }),
);

app.use(express.urlencoded({ extended: false, limit: "1mb" }));

app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(self)");
  next();
});

/**
 * Prevent browser/proxy cache for API responses.
 * Fixes stale 304 responses after delete/update actions.
 */
app.use("/api", (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  res.setHeader("Surrogate-Control", "no-store");
  next();
});

// Register health before registerRoutes(), whose PostgreSQL-backed session
// middleware applies to the dashboard APIs. This keeps the health probe usable
// even when the session store itself is slow or unavailable.
app.get("/api/health", async (_req, res) => {
  const startedAt = Date.now();
  try {
    await pool.query("select 1 as ok");
    return res.status(200).json({
      status: "ok",
      service: "telegram-attendance-manager",
      serverTime: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      database: { ok: true, latencyMs: Date.now() - startedAt },
    });
  } catch (error: any) {
    return res.status(503).json({
      status: "degraded",
      service: "telegram-attendance-manager",
      serverTime: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      database: {
        ok: false,
        latencyMs: Date.now() - startedAt,
        error: String(error?.message || "Database query failed").slice(0, 240),
      },
    });
  }
});

export function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });

  console.log(`${formattedTime} [${source}] ${message}`);
}

app.use((req, res, next) => {
  const startedAt = Date.now();

  res.on("finish", () => {
    if (req.path.startsWith("/api")) {
      const durationMs = Date.now() - startedAt;
      const line = `${req.method} ${req.path} ${res.statusCode} in ${durationMs}ms`;
      if (durationMs >= 5_000) console.warn(`[express] SLOW ${line}`);
      else log(line);
    }
  });

  next();
});

(async () => {
  if (process.env.RUN_DB_MIGRATIONS === "true") {
    log("Running reviewed database migrations...");
    const { runMigrations } = await import("../script/migrate");
    await runMigrations();
    log("Database migrations completed.");
  }

  app.use((req, res, next) => {
  const blockedPaths = [
    "/api/.env",
    "/api/env",
    "/api/config",
    "/api/settings",
    "/api/graphql",
    "/api/gql",
    "/.env",
  ];

  if (blockedPaths.includes(req.path)) {
    return res.status(404).json({ message: "Not found" });
  }

  next();
});

  await registerRoutes(httpServer, app);

  app.use((error: any, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return;

    if (error instanceof AttendanceError) {
      return res.status(error.statusCode).json({
        message: error.message,
        code: error.code,
      });
    }

    if (error instanceof ZodError) {
      return res.status(400).json({
        message: "Invalid request data",
        issues: error.issues,
      });
    }

    if (error?.code === "23505") {
      return res.status(409).json({
        message: "Duplicate value. This record already exists.",
      });
    }

    if (error?.code === "23503") {
      return res.status(409).json({
        message: "This record is still referenced and cannot be changed.",
      });
    }

    const status = error.status || error.statusCode || 500;

    console.error("Unhandled request error:", error);

    return res.status(status).json({
      message: status >= 500 ? "Internal Server Error" : error.message,
    });
  });

  if (process.env.NODE_ENV === "production") {
    serveStatic(app);
  } else {
    const { setupVite } = await import("../shared/vite");
    await setupVite(httpServer, app);
  }

  const port = Number.parseInt(process.env.PORT || "3000", 10);

  httpServer.listen({ port, host: "0.0.0.0" }, () => {
    log(`serving on port ${port}`);
  });
})();