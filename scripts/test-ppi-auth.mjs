import assert from "node:assert/strict";
import { createSign, generateKeyPairSync } from "node:crypto";
import { verifyCloudflareAccessJwt } from "../src/lib/ppi-access-token.ts";

const teamDomain = "https://xmrt-test.cloudflareaccess.com";
const audience = "test-application-audience";
const nowMs = Date.parse("2026-12-31T20:00:00.000Z");

function makeKey(kid) {
  const pair = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicExponent: 0x10001,
  });
  return {
    privateKey: pair.privateKey,
    jwk: { ...pair.publicKey.export({ format: "jwk" }), kid, alg: "RS256", use: "sig" },
  };
}

function makeToken(privateKey, claims, header = { alg: "RS256", kid: "key-1" }) {
  const encodedHeader = Buffer.from(JSON.stringify(header)).toString("base64url");
  const encodedClaims = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const signingInput = `${encodedHeader}.${encodedClaims}`;
  const signer = createSign("RSA-SHA256");
  signer.update(signingInput);
  signer.end();
  return `${signingInput}.${signer.sign(privateKey).toString("base64url")}`;
}

function makeFetcher(keys, calls = { count: 0 }) {
  return async () => {
    calls.count += 1;
    return new Response(JSON.stringify({ keys }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
}

const key1 = makeKey("key-1");
const baseClaims = {
  iss: teamDomain,
  aud: [audience],
  exp: Math.floor(nowMs / 1000) + 300,
  nbf: Math.floor(nowMs / 1000) - 10,
  email: "reviewer@example.com",
};

const validToken = makeToken(key1.privateKey, baseClaims);
const valid = await verifyCloudflareAccessJwt(validToken, {
  teamDomain,
  audience,
  nowMs,
  fetcher: makeFetcher([key1.jwk]),
});
assert.equal(valid.email, "reviewer@example.com");

await assert.rejects(
  verifyCloudflareAccessJwt(makeToken(key1.privateKey, { ...baseClaims, aud: ["wrong-audience"] }), {
    teamDomain,
    audience,
    nowMs,
    fetcher: makeFetcher([key1.jwk]),
  }),
  /audience/,
);

await assert.rejects(
  verifyCloudflareAccessJwt(makeToken(key1.privateKey, { ...baseClaims, exp: 1 }), {
    teamDomain,
    audience,
    nowMs,
    fetcher: makeFetcher([key1.jwk]),
  }),
  /expired/,
);

await assert.rejects(
  verifyCloudflareAccessJwt(makeToken(key1.privateKey, { ...baseClaims, nbf: Math.floor(nowMs / 1000) + 600 }), {
    teamDomain,
    audience,
    nowMs,
    fetcher: makeFetcher([key1.jwk]),
  }),
  /not yet valid/,
);

const otherKey = makeKey("key-1");
await assert.rejects(
  verifyCloudflareAccessJwt(makeToken(otherKey.privateKey, baseClaims), {
    teamDomain,
    audience,
    nowMs,
    fetcher: makeFetcher([key1.jwk]),
  }),
  /signature/,
);

const key2 = makeKey("key-2");
const rotationCalls = { count: 0 };
const rotated = await verifyCloudflareAccessJwt(
  makeToken(key2.privateKey, baseClaims, { alg: "RS256", kid: "key-2" }),
  {
    teamDomain,
    audience,
    nowMs,
    fetcher: makeFetcher([key2.jwk], rotationCalls),
  },
);
assert.equal(rotated.email, "reviewer@example.com");
assert.equal(rotationCalls.count, 1, "unknown cached kid should trigger one JWKS refresh");

console.log("Cloudflare Access JWT tests passed.");
