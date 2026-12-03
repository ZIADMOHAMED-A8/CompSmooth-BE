import { z } from "zod";

const moneySchema = z.coerce
  .number()
  .finite()
  .nonnegative("Cost values must be zero or greater.");

const US_STATE_CODES = new Set([
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID",
  "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO",
  "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA",
  "PR", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
]);

const ADDRESS_FORMAT_HINT =
  'Use the format "1713 Hillside Dr, Tampa, FL 33610".';

const PO_BOX_PATTERN = /\b(p\.?\s*o\.?\s*box|post\s+office\s+box)\b/i;

// Address format required by the comps engine:
//   {street number} {street name} [unit], {city}, {ST} {12345}
// Casing is free (the engine normalizes it); whitespace is collapsed and the
// state code is upper-cased so the stored city/state/zip are consistent.
const addressSchema = z
  .string()
  .trim()
  .min(1, "Address is required.")
  .max(200, "Address is too long.")
  .transform((value) => value.replace(/\s+/g, " ").replace(/\s*,\s*/g, ", "))
  .superRefine((value, ctx) => {
    const fail = (message) =>
      ctx.addIssue({ code: "custom", message: `${message} ${ADDRESS_FORMAT_HINT}` });

    if (PO_BOX_PATTERN.test(value)) {
      return fail("PO Boxes are not supported; please enter a physical property address.");
    }

    const parts = value.split(",").map((part) => part.trim());
    if (parts.length !== 3 || parts.some((part) => !part)) {
      return fail(
        "Address must have exactly three comma-separated parts: street, city, and state with zip (no county, country, or extra labels)."
      );
    }

    const [street, city, stateZip] = parts;

    if (!/^\d+[A-Za-z]?(-\d+)?\s+\S+/.test(street)) {
      return fail("Street must start with a street number followed by the street name.");
    }

    if (!/^[A-Za-z][A-Za-z .'-]*$/.test(city)) {
      return fail("City is missing or invalid.");
    }

    const stateZipMatch = /^([A-Za-z]{2}) (\d{5})$/.exec(stateZip);
    if (!stateZipMatch) {
      return fail("State and zip must be a 2-letter state code followed by a 5-digit zip code.");
    }

    if (!US_STATE_CODES.has(stateZipMatch[1].toUpperCase())) {
      return fail(`"${stateZipMatch[1]}" is not a valid US state code.`);
    }
  })
  .transform((value) =>
    value.replace(/, ([A-Za-z]{2}) (\d{5})$/, (_, state, zip) => `, ${state.toUpperCase()} ${zip}`)
  );

export const runCompsSchema = z.object({
  body: z.object({
    address: addressSchema,
    repairs: moneySchema,
    buying_costs: moneySchema.optional().default(0),
    holding_costs: moneySchema.optional().default(0),
    selling_costs: moneySchema.optional().default(0),
    desired_profit: moneySchema,
  }),
});

export const getPropertiesSchema = z.object({
  query: z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }),
});
