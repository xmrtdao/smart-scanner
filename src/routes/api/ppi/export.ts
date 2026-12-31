import { createFileRoute } from "@tanstack/react-router";
import { exportApprovedObservations } from "@/lib/ppi-ledger.server";
import {
  getPpiDatabase,
  ppiErrorResponse,
  requirePpiIdentity,
} from "@/lib/ppi-auth.server";

export const Route = createFileRoute("/api/ppi/export")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          await requirePpiIdentity(request, { reviewer: true });
          const url = new URL(request.url);
          const productIds = url.searchParams.getAll("productId");
          if (!productIds.length || productIds.length > 50) {
            return Response.json(
              { error: "Supply between 1 and 50 productId query parameters" },
              { status: 400 },
            );
          }
          const observations = await exportApprovedObservations(getPpiDatabase(), productIds);
          return Response.json(
            {
              observations,
              count: observations.length,
              eligibility: "approved_receipts_and_completed_transactions_only",
            },
            { headers: { "Cache-Control": "no-store" } },
          );
        } catch (error) {
          return ppiErrorResponse(error);
        }
      },
    },
  },
});
