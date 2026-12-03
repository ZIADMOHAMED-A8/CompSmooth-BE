import { AppError } from "../utils/AppError.js";

export function errorHandler(err, req, res, next) {
  if (res.headersSent) {
    return next(err);
  }

  const isJwtError =
    err.name === "JsonWebTokenError" || err.name === "TokenExpiredError";
  const statusCode = isJwtError ? 401 : err instanceof AppError ? err.statusCode : 500;
  const publicMessage = isJwtError
    ? "Invalid or expired refresh token."
    : err instanceof AppError
      ? err.message
      : "We couldn't complete your request. Please try again.";
  // Server configuration and unexpected failures belong in the server logs,
  // not in a response that exposes implementation details to clients.
  const message = statusCode >= 500 && statusCode < 502
    ? "We couldn't complete your request right now. Please try again shortly."
    : publicMessage;

  if (statusCode >= 500) {
    console.error(err);
  }

  res.status(statusCode).json({
    success: false,
    message,
  });
}
