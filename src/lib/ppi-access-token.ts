export type CloudflareAccessClaims = {
  iss?: string;
  aud?: string | string[];
  exp?: number;
  nbf?: number;
  email?: string;
};

type AccessJwk = JsonWebKey & { kid?: string; alg?: string; use?: string };
type VerificationOptions = {
  teamDomain: string;
  audience: string;
  fetcher?: typeof fetch;
  nowMs?: number;
};

const jwksCache = new Map<string, { expiresAt: number; keys: AccessJwk[] }>();

export class AccessTokenError extends Error {
  readonly status: 401 | 503;

  constructor(message: string, status: 401 | 503 = 401) {
    super(message);
    this.status = status;
    this.name = "AccessTokenError";
  }
}

function decodeBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function decodeJsonPart<T>(value: string): T {
  return JSON.parse(new TextDecoder().decode(decodeBase64Url(value))) as T;
}

async function getAccessKeys(
  teamDomain: string,
  fetcher: typeof fetch,
  nowMs: number,
  forceRefresh = false,
): Promise<AccessJwk[]> {
  const cached = jwksCache.get(teamDomain);
  if (!forceRefresh && cached && cached.expiresAt > nowMs) return cached.keys;

  let response: Response;
  try {
    response = await fetcher(new URL("/cdn-cgi/access/certs", teamDomain), {
      headers: { Accept: "application/json" },
    });
  } catch {
    throw new AccessTokenError("Unable to retrieve Access signing keys", 503);
  }
  if (!response.ok) throw new AccessTokenError("Unable to retrieve Access signing keys", 503);
  const payload = (await response.json()) as { keys?: AccessJwk[] };
  if (!Array.isArray(payload.keys) || payload.keys.length === 0) {
    throw new AccessTokenError("Access signing keys are unavailable", 503);
  }
  jwksCache.set(teamDomain, { keys: payload.keys, expiresAt: nowMs + 5 * 60 * 1000 });
  return payload.keys;
}

export async function verifyCloudflareAccessJwt(
  token: string,
  options: VerificationOptions,
): Promise<CloudflareAccessClaims> {
  if (token.length > 16_384) throw new AccessTokenError("Access token is too large");
  const parts = token.split(".");
  if (parts.length !== 3) throw new AccessTokenError("Invalid Access token");

  let header: { alg?: string; kid?: string };
  let claims: CloudflareAccessClaims;
  try {
    header = decodeJsonPart(parts[0] ?? "");
    claims = decodeJsonPart(parts[1] ?? "");
  } catch {
    throw new AccessTokenError("Invalid Access token encoding");
  }

  if (header.alg !== "RS256" || !header.kid) {
    throw new AccessTokenError("Unsupported Access token signing algorithm");
  }
  if (claims.iss !== options.teamDomain) {
    throw new AccessTokenError("Invalid Access token issuer");
  }
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audiences.includes(options.audience)) {
    throw new AccessTokenError("Invalid Access token audience");
  }
  const currentTime = Math.floor((options.nowMs ?? Date.now()) / 1000);
  if (typeof claims.exp !== "number" || claims.exp <= currentTime) {
    throw new AccessTokenError("Access token has expired");
  }
  if (typeof claims.nbf === "number" && claims.nbf > currentTime + 60) {
    throw new AccessTokenError("Access token is not yet valid");
  }

  const fetcher = options.fetcher ?? fetch;
  const findSigningKey = (keys: AccessJwk[]) =>
    keys.find(
      (key) =>
        key.kid === header.kid &&
        key.kty === "RSA" &&
        (!key.alg || key.alg === "RS256") &&
        (!key.use || key.use === "sig"),
    );
  let keyData = findSigningKey(
    await getAccessKeys(options.teamDomain, fetcher, options.nowMs ?? Date.now()),
  );
  if (!keyData) {
    keyData = findSigningKey(
      await getAccessKeys(options.teamDomain, fetcher, options.nowMs ?? Date.now(), true),
    );
  }
  if (!keyData) throw new AccessTokenError("Unknown Access signing key");

  try {
    const key = await crypto.subtle.importKey(
      "jwk",
      keyData,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const valid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      new Uint8Array(decodeBase64Url(parts[2] ?? "")),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
    );
    if (!valid) throw new AccessTokenError("Invalid Access token signature");
  } catch (error) {
    if (error instanceof AccessTokenError) throw error;
    throw new AccessTokenError("Unable to verify Access token");
  }
  return claims;
}
