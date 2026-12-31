import { createFileRoute } from "@tanstack/react-router";
import {
  getPpiDatabase,
  ppiErrorResponse,
  requirePpiIdentity,
  readPpiJson,
  requireSameOrigin,
} from "@/lib/ppi-auth.server";
import { listPendingObservations, submitObservation } from "@/lib/ppi-ledger.server";

export const Route = createFileRoute("/api/ppi/observations")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          await requirePpiIdentity(request, { reviewer: true });
          const observations = await listPendingObservations(getPpiDatabase());
          return Response.json(
            { observations, count: observations.length },
            { headers: { "Cache-Control": "no-store" } },
          );
        } catch (error) {
          return ppiErrorResponse(error);
        }
      },
      POST: async ({ request }) => {
        try {
          requireSameOrigin(request);
          const identity = await requirePpiIdentity(request);
          const result = await submitObservation(
            getPpiDatabase(),
            await readPpiJson(request),
            identity.email,
          );
          return Response.json(result, {
            status: 201,
            headers: { "Cache-Control": "no-store" },
          });
        } catch (error) {
          return ppiErrorResponse(error);
        }
      },
    },
  },
});
