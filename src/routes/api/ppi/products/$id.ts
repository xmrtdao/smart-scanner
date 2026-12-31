import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { activateCanonicalProduct } from "@/lib/ppi-ledger.server";
import {
  getPpiDatabase,
  ppiErrorResponse,
  requirePpiIdentity,
  readPpiJson,
  requireSameOrigin,
} from "@/lib/ppi-auth.server";

const ActivationSchema = z.object({
  action: z.literal("activate"),
  reason: z.string().trim().min(1).max(1000),
}).strict();

export const Route = createFileRoute("/api/ppi/products/$id")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        try {
          requireSameOrigin(request);
          const identity = await requirePpiIdentity(request, { reviewer: true });
          const body = ActivationSchema.parse(await readPpiJson(request));
          await activateCanonicalProduct(
            getPpiDatabase(),
            params.id,
            identity.email,
            body.reason,
          );
          return Response.json({ success: true, status: "active" });
        } catch (error) {
          return ppiErrorResponse(error);
        }
      },
    },
  },
});
