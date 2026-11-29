import Stripe from "stripe";
import { AppError } from "./AppError.js";

let stripeClient;

export function getStripeClient() {
  if (!process.env.STRIPE_SECRET_KEY) {
    throw new AppError("STRIPE_SECRET_KEY is not configured.", 500);
  }

  stripeClient ??= new Stripe(process.env.STRIPE_SECRET_KEY);
  return stripeClient;
}
