import "dotenv/config";
import express from "express";
import helmet from "helmet";
import cors from "cors";
import expressSanitizer from "express-sanitizer";
import { rateLimit } from "express-rate-limit";
import propertyController from "./modules/property/property.controller.js";
import userController from "./modules/user/user.controller.js";
import { paddleWebhook } from "./modules/user/user.service.js";
import asyncWrapper from "./middlewares/asyncWrapper.js";
import { errorHandler } from "./middleware/errorHandler.js";
import plansController from "./modules/plans/plans.controller.js";
import otpController from "./modules/otp/otp.controller.js";

const app = express();
const PORT = process.env.PORT || 5000;

function getTrustProxyHops() {
  const configuredHops = process.env.TRUST_PROXY_HOPS;

  if (configuredHops === undefined) {
    return 0;
  }

  const hops = Number(configuredHops);
  if (!Number.isInteger(hops) || hops < 0) {
    throw new Error("TRUST_PROXY_HOPS must be a non-negative integer.");
  }

  return hops;
}

// Configure this to the exact number of trusted reverse proxies in production.
// Leaving it at zero prevents clients from spoofing their IP via X-Forwarded-For.
app.set("trust proxy", getTrustProxyHops());

app.use(helmet());

// Only these browser origins may call the API. Override with a
// comma-separated CORS_ORIGINS env var if more are needed.
const allowedOrigins = (process.env.CORS_ORIGINS || "https://www.compsmooth.site,https://compsmooth.site")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(
  cors({
    origin: allowedOrigins,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    maxAge: 600,
  })
);

// Paddle webhook: mounted before the rate limiter so Paddle's deliveries and
// retries are never throttled (they are authenticated by signature), and before
// the JSON body parser because signature verification needs the raw body.
app.post(
  "/api/users/paddle-webhook",
  express.raw({ type: "application/json" }),
  asyncWrapper(paddleWebhook)
);

// Apply one shared per-IP limit to every other route, including the health
// endpoint. The in-memory store is appropriate for a single instance.
const apiRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    res.status(429).json({
      success: false,
      message: "Too many requests. Please try again in a minute.",
    });
  },
});

app.use(apiRateLimiter);

function sanitizeInput(value, sanitize, key = "") {
  if (key.toLowerCase().includes("password")) {
    return value;
  }

  if (typeof value === "string") {
    return sanitize(value);
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeInput(item, sanitize, key));
  }

  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        sanitizeInput(item, sanitize, key),
      ])
    );
  }

  return value;
}

app.use(express.json());
app.use(expressSanitizer());
app.use((req, res, next) => {
  if (req.body) {
    req.body = sanitizeInput(req.body, req.sanitize);
  }

  if (req.query) {
    Object.defineProperty(req, "query", {
      value: sanitizeInput(req.query, req.sanitize),
      writable: true,
      configurable: true,
      enumerable: true,
    });
  }

  next();
});

app.get("/health", (req, res) => {
  res.json({ success: true, message: "CompSmooth API is running." });
});

app.use("/api/users", userController);
app.use("/api/otp", otpController);
app.use("/api", propertyController);
app.use('/api/plans',plansController)
app.use(errorHandler);

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});

export default app;
