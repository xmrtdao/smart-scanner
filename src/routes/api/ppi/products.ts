import { createFileRoute } from "@tanstack/react-router";
import {
  createCanonicalProduct,
} from "@/lib/ppi-ledger.server";
import {
  getPpiDatabase,
  ppiErrorResponse,
  requirePpiIdentity,
  readPpiJson,
  requireSameOrigin,
} from "@/lib/ppi-auth.server";

export const Route = createFileRoute("/api/ppi/products")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          requireSameOrigin(request);
          const identity = await requirePpiIdentity(request, { reviewer: true });
          const result = await createCanonicalProduct(
            getPpiDatabase(),
            await readPpiJson(request),
            identity.email,
          );
          return Response.json(result, { status: 201 });
        } catch (error) {
          return ppiErrorResponse(error);
        }
      },
    },
  },
});
