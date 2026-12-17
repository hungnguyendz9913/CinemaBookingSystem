import { UnsecuredJWT } from "jose";
import { describe, expect, it } from "vitest";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import {
  signAccessToken,
  verifyAccessToken,
} from "../../src/services/access-token.js";

const TEST_CONFIG = {
  JWT_ACCESS_SECRET: "a-very-long-unit-test-jwt-access-secret-32bytes!",
  JWT_ISSUER: "cinema-core",
  JWT_AUDIENCE: "cinema-web",
  JWT_ACCESS_TTL_SECONDS: 900,
};

const SAMPLE_USER = {
  id: "550e8400-e29b-41d4-a716-446655440000",
  role: "manager",
  cinemaClusterId: "11111111-1111-4111-8111-111111111111",
  sessionVersion: 3,
};

describe("Core access-token JWT sign/verify helpers", () => {
  it("signs and verifies a valid HS256 access token with required claims and 900s TTL", async () => {
    const token = await signAccessToken({ user: SAMPLE_USER, config: TEST_CONFIG });
    const claims = await verifyAccessToken({ token, config: TEST_CONFIG });

    expect(claims.sub).toBe(SAMPLE_USER.id);
    expect(claims.role).toBe("manager");
    expect(claims.cinemaClusterId).toBe(SAMPLE_USER.cinemaClusterId);
    expect(claims.sessionVersion).toBe(3);
    expect(claims.iss).toBe("cinema-core");
    expect(claims.aud).toBe("cinema-web");
    expect(typeof claims.jti).toBe("string");
    expect(claims.exp - claims.iat).toBe(900);
  });

  it("rejects alg:none unsecured tokens with 401 AUTH_UNAUTHORIZED", async () => {
    const algNoneToken = new UnsecuredJWT({
      role: "admin",
      cinemaClusterId: null,
      sessionVersion: 1,
    })
      .setSubject(SAMPLE_USER.id)
      .setIssuer(TEST_CONFIG.JWT_ISSUER)
      .setAudience(TEST_CONFIG.JWT_AUDIENCE)
      .setJti("unsecured-jti")
      .setIssuedAt()
      .setExpirationTime("15m")
      .encode();

    await expect(
      verifyAccessToken({ token: algNoneToken, config: TEST_CONFIG }),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: ERROR_CODES.AUTH_UNAUTHORIZED,
    });
  });

  it("rejects tampered JWT payload or signature with 401 AUTH_UNAUTHORIZED", async () => {
    const token = await signAccessToken({ user: SAMPLE_USER, config: TEST_CONFIG });
    const [header, payload, signature] = token.split(".");
    const tamperedPayload = Buffer.from(
      JSON.stringify({
        ...JSON.parse(Buffer.from(payload, "base64url").toString("utf8")),
        role: "admin",
      }),
    ).toString("base64url");

    await expect(
      verifyAccessToken({
        token: `${header}.${tamperedPayload}.${signature}`,
        config: TEST_CONFIG,
      }),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: ERROR_CODES.AUTH_UNAUTHORIZED,
    });
  });

  it("rejects tokens signed with a different secret with 401 AUTH_UNAUTHORIZED", async () => {
    const token = await signAccessToken({
      user: SAMPLE_USER,
      config: { ...TEST_CONFIG, JWT_ACCESS_SECRET: "x".repeat(48) },
    });

    await expect(
      verifyAccessToken({ token, config: TEST_CONFIG }),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: ERROR_CODES.AUTH_UNAUTHORIZED,
    });
  });

  it("rejects tokens with mismatched issuer with 401 AUTH_UNAUTHORIZED", async () => {
    const token = await signAccessToken({
      user: SAMPLE_USER,
      config: { ...TEST_CONFIG, JWT_ISSUER: "wrong-issuer" },
    });

    await expect(
      verifyAccessToken({ token, config: TEST_CONFIG }),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: ERROR_CODES.AUTH_UNAUTHORIZED,
    });
  });

  it("rejects tokens with mismatched audience with 401 AUTH_UNAUTHORIZED", async () => {
    const token = await signAccessToken({
      user: SAMPLE_USER,
      config: { ...TEST_CONFIG, JWT_AUDIENCE: "wrong-audience" },
    });

    await expect(
      verifyAccessToken({ token, config: TEST_CONFIG }),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: ERROR_CODES.AUTH_UNAUTHORIZED,
    });
  });

  it("signals 401 AUTH_TOKEN_EXPIRED for a validly signed expired token", async () => {
    const issuedAt = Math.floor(Date.now() / 1000) - 1000;
    const token = await signAccessToken({
      user: SAMPLE_USER,
      config: TEST_CONFIG,
      nowEpochSeconds: issuedAt,
      ttlSeconds: 60,
    });

    await expect(
      verifyAccessToken({ token, config: TEST_CONFIG }),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: ERROR_CODES.AUTH_TOKEN_EXPIRED,
    });
  });

  it("rejects expired tokens that are also tampered with 401 AUTH_UNAUTHORIZED (not AUTH_TOKEN_EXPIRED)", async () => {
    const issuedAt = Math.floor(Date.now() / 1000) - 1000;
    const token = await signAccessToken({
      user: SAMPLE_USER,
      config: TEST_CONFIG,
      nowEpochSeconds: issuedAt,
      ttlSeconds: 60,
    });
    const parts = token.split(".");
    const badSig = `${parts[0]}.${parts[1]}.tamperedSignatureValue`;

    await expect(
      verifyAccessToken({ token: badSig, config: TEST_CONFIG }),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: ERROR_CODES.AUTH_UNAUTHORIZED,
    });
  });

  it("rejects malformed strings and invalid custom role or sessionVersion claims", async () => {
    await expect(
      verifyAccessToken({ token: "not-a-jwt", config: TEST_CONFIG }),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: ERROR_CODES.AUTH_UNAUTHORIZED,
    });

    const badRoleToken = await signAccessToken({
      user: { ...SAMPLE_USER, role: "guest" },
      config: TEST_CONFIG,
    });
    await expect(
      verifyAccessToken({ token: badRoleToken, config: TEST_CONFIG }),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: ERROR_CODES.AUTH_UNAUTHORIZED,
    });
  });
});
