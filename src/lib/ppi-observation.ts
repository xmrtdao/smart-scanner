import { z } from "zod";

/**
 * Portable, provenance-preserving observation contract for the XMRT PPI pilot.
 *
 * Asking prices, completed transactions and receipt prices remain distinct.
 * Missing geography and evidence are represented as unknown, never guessed.
 */
export const PriceObservationSchema = z.object({
  schemaVersion: z.literal("1.0"),
  observationId: z.string().uuid(),
  product: z.object({
    canonicalProductId: z.string().min(1).max(160),
    variantId: z.string().max(160).optional(),
    category: z.string().min(1).max(120),
    title: z.string().min(1).max(300),
    condition: z.enum(["new", "open_box", "used", "refurbished", "parts_only", "unknown"]),
  }),
  price: z.object({
    amount: z.string().regex(/^(0|[1-9]\d*)(\.\d{1,4})?$/),
    currency: z.string().regex(/^[A-Z]{3}$/),
    quantity: z.string().regex(/^[1-9]\d*(\.\d{1,6})?$/),
    unit: z.enum(["item", "kg", "g", "litre", "ml", "metre", "sqm", "kwh", "hour", "month"]),
    taxIncluded: z.enum(["yes", "no", "unknown"]),
    shippingIncluded: z.enum(["yes", "no", "unknown"]),
    promotion: z.enum(["none", "discounted", "coupon_required", "unknown"]),
  }),
  priceBasis: z.enum(["asking_price", "completed_transaction", "receipt_price", "survey_quote"]),
  availability: z.enum(["available", "sold", "out_of_stock", "unknown"]),
  market: z.object({
    countryCode: z.string().regex(/^[A-Z]{2}$/).optional(),
    admin1: z.string().max(120).optional(),
    locality: z.string().max(120).optional(),
  }).optional(),
  source: z.object({
    sourceType: z.enum(["merchant_listing", "marketplace_listing", "price_aggregator", "receipt", "survey", "merchant_api", "manual"]),
    sourceName: z.string().min(1).max(120),
    sourceUrl: z.string().url().optional(),
    sourceRecordId: z.string().max(200).optional(),
    capturedAt: z.string().datetime({ offset: true }),
    sourceConfirmedAt: z.string().date().optional(),
    evidenceSha256: z.string().regex(/^[a-fA-F0-9]{64}$/).optional(),
    collectorId: z.string().min(1).max(160),
    collectionMethod: z.enum(["api", "automated_capture", "camera_ocr", "manual_entry", "receipt_upload"]),
  }),
  quality: z.object({
    verification: z.enum(["unverified", "source_checked", "receipt_checked", "transaction_verified"]),
    duplicateGroupId: z.string().uuid().optional(),
    exclusionReason: z.string().max(500).optional(),
  }),
}).strict();

export type PriceObservation = z.infer<typeof PriceObservationSchema>;

export type ObservationValidation =
  | { ok: true; observation: PriceObservation }
  | { ok: false; issues: Array<{ path: string; message: string }> };

export function validatePriceObservation(input: unknown): ObservationValidation {
  const result = PriceObservationSchema.safeParse(input);
  if (result.success) return { ok: true, observation: result.data };
  return {
    ok: false,
    issues: result.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    })),
  };
}

/** Stable key for deduplication; this is a candidate match, not proof of duplication. */
export function observationDedupKey(input: PriceObservation): string {
  const market = input.market
    ? [input.market.countryCode ?? "", input.market.admin1 ?? "", input.market.locality ?? ""].join("|")
    : "market-unknown";
  return [
    input.product.canonicalProductId,
    input.product.variantId ?? "",
    input.price.amount,
    input.price.currency,
    input.price.quantity,
    input.price.unit,
    input.priceBasis,
    input.source.sourceName.toLowerCase(),
    input.source.sourceRecordId ?? input.source.sourceUrl ?? "",
    market,
  ].join("::");
}

/** Decimal-string conversion is explicit; do not round or convert currencies here. */
export function pricePerUnit(input: PriceObservation): number {
  const amount = Number(input.price.amount);
  const quantity = Number(input.price.quantity);
  if (!Number.isFinite(amount) || !Number.isFinite(quantity) || quantity <= 0) {
    throw new Error("Invalid amount or quantity");
  }
  return amount / quantity;
}
