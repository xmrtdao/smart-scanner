import { env } from "cloudflare:workers";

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

type AccessClaims = {
  iss?: string;
  aud?: string | string[];
  exp?: number;
  nbf?: number;
  email?: string;
};

type AccessJwk = JsonWebKey & { kid?: string; alg?: string; use?: string };
let jwksCache: { expiresAt: number; keys: AccessJwk[] } | undefined;

function decodeBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function decodeJsonPart<T>(value: string): T {
  return JSON.parse(new TextDecoder().decode(decodeBase64Url(value))) as T;
}

async function getAccessKeys(teamDomain: string, forceRefresh = false): Promise<AccessJwk[]> {
  if (!forceRefresh && jwksCache && jwksCache.expiresAt > Date.now()) return jwksCache.keys;

  let response: Response;
  try {
    response = await fetch(new URL("/cdn-cgi/access/certs", teamDomain), {
      headers: { Accept: "application/json" },
    });
  } catch {
    throw new PpiAuthError("Unable to retrieve Access signing keys", 503);
  }
  if (!response.ok) throw new PpiAuthError("Unable to retrieve Access signing keys", 503);
  const payload = (await response.json()) as { keys?: AccessJwk[] };
  if (!Array.isArray(payload.keys) || payload.keys.length === 0) {
    throw new PpiAuthError("Access signing keys are unavailable", 503);
  }
  jwksCache = { keys: payload.keys, expiresAt: Date.now() + 5 * 60 * 1000 };
  return payload.keys;
}

async function verifyAccessToken(
  token: string,
  teamDomain: string,
  audience: string,
): Promise<AccessClaims> {
  const parts = token.split(".");
  if (parts.length !== 3) throw new PpiAuthError("Invalid Access token", 401);

  let header: { alg?: string; kid?: string };
  let claims: AccessClaims;
  try {
    header = decodeJsonPart(parts[0] ?? "");
    claims = decodeJsonPart(parts[1] ?? "");
  } catch {
    throw new PpiAuthError("Invalid Access token encoding", 401);
  }

  if (header.alg !== "RS256" || !header.kid) {
    throw new PpiAuthError("Unsupported Access token signing algorithm", 401);
  }
  if (claims.iss !== teamDomain) throw new PpiAuthError("Invalid Access token issuer", 401);
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audiences.includes(audience)) throw new PpiAuthError("Invalid Access token audience", 401);
  const currentTime = Math.floor(Date.now() / 1000);
  if (typeof claims.exp !== "number" || claims.exp <= currentTime) {
    throw new PpiAuthError("Access token has expired", 401);
  }
  if (typeof claims.nbf === "number" && claims.nbf > currentTime + 60) {
    throw new PpiAuthError("Access token is not yet valid", 401);
  }

  if (token.length > 16_384) throw new PpiAuthError("Access token is too large", 401);
  const findSigningKey = (keys: AccessJwk[]) =>
    keys.find(
      (key) =>
        key.kid === header.kid &&
        key.kty === "RSA" &&
        (!key.alg || key.alg === "RS256") &&
        (!key.use || key.use === "sig"),
    );
  let keyData = findSigningKey(await getAccessKeys(teamDomain));
  if (!keyData) {
    keyData = findSigningKey(await getAccessKeys(teamDomain, true));
  }
  if (!keyData) throw new PpiAuthError("Unknown Access signing key", 401);

  let valid = false;
  try {
    const key = await crypto.subtle.importKey(
      "jwk",
      keyData,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    valid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      decodeBase64Url(parts[2] ?? ""),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
    );
  } catch {
    throw new PpiAuthError("Unable to verify Access token", 401);
  }
  if (!valid) throw new PpiAuthError("Invalid Access token signature", 401);
  return claims;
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
  const claims = await verifyAccessToken(token, teamDomain, audience);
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
