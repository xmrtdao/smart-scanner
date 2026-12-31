import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import {
  getPpiDatabase,
  ppiErrorResponse,
  requirePpiIdentity,
  readPpiJson,
  requireSameOrigin,
} from "@/lib/ppi-auth.server";
import { recordCorrection, reviewObservation } from "@/lib/ppi-ledger.server";

const ActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("review"),
    decision: z.enum(["approved", "rejected"]),
    reason: z.string().trim().min(1).max(1000),
  }).strict(),
  z.object({
    action: z.literal("correct"),
    observation: z.unknown(),
    reason: z.string().trim().min(1).max(1000),
  }).strict(),
]);

export const Route = createFileRoute("/api/ppi/observations/$id")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        try {
          requireSameOrigin(request);
          const identity = await requirePpiIdentity(request, { reviewer: true });
          const body = ActionSchema.parse(await readPpiJson(request));
          const db = getPpiDatabase();
          if (body.action === "review") {
            await reviewObservation(db, params.id, body.decision, identity.email, body.reason);
            return Response.json({ success: true, status: body.decision });
          }
          const result = await recordCorrection(
            db,
            params.id,
            body.observation,
            identity.email,
            body.reason,
          );
          return Response.json({ success: true, ...result }, { status: 201 });
        } catch (error) {
          return ppiErrorResponse(error);
        }
      },
    },
  },
});
