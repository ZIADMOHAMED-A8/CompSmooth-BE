import { Paddle, Environment } from "@paddle/paddle-node-sdk";
import { AppError } from "./AppError.js";

let paddleClient;

export function getPaddleClient() {
  if (!process.env.paddle_api_key) {
    throw new AppError("paddle_api_key is not configured.", 500);
  }

  if (!paddleClient) {
    const isSandbox = process.env.paddle_api_key.startsWith("pdl_sdbx_");
    paddleClient = new Paddle(process.env.paddle_api_key, {
      environment: isSandbox ? Environment.sandbox : Environment.production,
    });
  }

  return paddleClient;
}

