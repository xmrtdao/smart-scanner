import { env } from "cloudflare:workers";
import {
  AccessTokenError,
  verifyCloudflareAccessJwt,
  type CloudflareAccessClaims,
} from "./ppi-access-token";

export type PpiRuntimeEnv = {
  PPI_DB?: unknown;
  PPI_ACCESS_TEAM_DOMAIN?: string;
  PPI_ACCESS_AUD?: string;
  PPI_REVIEWER_EMAILS?: string;
};

export class PpiAuthError extends Error {
  constructor(
    message: string,
    readonly status: 401 | 403 | 413 | 503,
  ) {
    super(message);
    this.name = "PpiAuthError";
  }
}


export async function requirePpiIdentity(
  request: Request,
  options: { reviewer?: boolean } = {},
): Promise<{ email: string }> {
  const runtime = env as unknown as PpiRuntimeEnv;
  const teamDomain = runtime.PPI_ACCESS_TEAM_DOMAIN;
  const audience = runtime.PPI_ACCESS_AUD;
  if (!teamDomain || !audience) {
    throw new PpiAuthError("PPI Access authentication is not configured", 503);
  }

  let normalizedDomain: string;
  try {
    const parsed = new URL(teamDomain);
    if (parsed.protocol !== "https:" || parsed.pathname !== "/" || parsed.search || parsed.hash) {
      throw new Error("Invalid team domain");
    }
    normalizedDomain = parsed.origin;
  } catch {
    throw new PpiAuthError("PPI Access team domain is misconfigured", 503);
  }
  if (normalizedDomain !== teamDomain) {
    throw new PpiAuthError("PPI Access team domain must be an HTTPS origin", 503);
  }

  const token = request.headers.get("cf-access-jwt-assertion");
  if (!token) throw new PpiAuthError("Cloudflare Access authentication is required", 401);
  let claims: CloudflareAccessClaims;
  try {
    claims = await verifyCloudflareAccessJwt(token, { teamDomain, audience });
  } catch (error) {
    if (error instanceof AccessTokenError) {
      throw new PpiAuthError(error.message, error.status);
    }
    throw new PpiAuthError("Unable to verify Access identity", 401);
  }
  const email = claims.email?.trim().toLowerCase();
  if (!email || !email.includes("@")) throw new PpiAuthError("Access identity has no valid email", 403);

  if (options.reviewer) {
    const reviewers = (runtime.PPI_REVIEWER_EMAILS ?? "")
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean);
    if (!reviewers.length) {
      throw new PpiAuthError("PPI reviewer allowlist is not configured", 503);
    }
    if (!reviewers.includes(email)) throw new PpiAuthError("PPI reviewer access is required", 403);
  }

  return { email };
}

export function requireSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  if (!origin || origin !== new URL(request.url).origin) {
    throw new PpiAuthError("Cross-origin requests are not allowed", 403);
  }
}

export function getPpiDatabase() {
  const database = (env as unknown as PpiRuntimeEnv).PPI_DB;
  if (!database || typeof database !== "object") {
    throw new PpiAuthError("PPI database binding is not configured", 503);
  }
  return database as import("./ppi-ledger.server").PpiD1Database;
}

export function ppiErrorResponse(error: unknown): Response {
  if (error instanceof PpiAuthError) {
    return Response.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof SyntaxError) {
    return Response.json({ error: "Request body must be valid JSON" }, { status: 400 });
  }
  if (error && typeof error === "object" && "issues" in error) {
    return Response.json({ error: "Request validation failed", details: error.issues }, { status: 400 });
  }
  const message = error instanceof Error ? error.message : "";
  if (/not found/i.test(message)) {
    return Response.json({ error: message }, { status: 404 });
  }
  if (/already|only pending|must be|requires|reason is required|missing or not active|not in draft/i.test(message)) {
    return Response.json({ error: message }, { status: 409 });
  }
  return Response.json({ error: "Internal PPI service error" }, { status: 500 });
}

export async function readPpiJson(request: Request, maxBytes = 64 * 1024): Promise<unknown> {
  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (declaredLength > maxBytes) {
    throw new PpiAuthError("Request body exceeds the PPI API size limit", 413);
  }
  const body = await request.text();
  if (new TextEncoder().encode(body).byteLength > maxBytes) {
    throw new PpiAuthError("Request body exceeds the PPI API size limit", 413);
  }
  return JSON.parse(body) as unknown;
}
