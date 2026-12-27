import { createPublicKey, generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseEnv } from "../../src/config/env.js";

const DEV_PUBLIC_KEY = "MCowBQYDK2VwAyEALBgF0ERJvjbTImAz9z4GlfraOGwX+Euf1OgvFij/55k=";
const DEV_PRIVATE_KEY = "MC4CAQAwBQYDK2VwBCIEIOs7CkREfcTGfQsGyPWjq14nyS3kBJbTL/thakjIPmuW";
const DEV_KEY_HASH = "952a843b53413969d9e0b5fa4794779035953df41ab6e352db7c3c282109d4c2";
const der = (key, type) => key.export({ type, format: "der" }).toString("base64");
const pair = generateKeyPairSync("ed25519");
const production = {
  NODE_ENV: "production",
  PAYMENT_DATABASE_URL: "postgresql://payment_role:unique@postgres/payment_db",
  CORE_S2S_ED25519_PUBLIC_KEY: der(pair.publicKey, "spki"),
  CORE_PAYMENT_API_KEY_HASH: "a".repeat(64),
};
const relay = {
  CORE_WEBHOOK_URL: "http://core:4000",
  CORE_PAYMENT_EVENTS_API_KEY: "unique-events-api-key",
  CORE_WEBHOOK_HMAC_SECRET: "unique-webhook-secret",
  PAYMENT_EVENTS_SIGNING_KEY: der(pair.privateKey, "pkcs8"),
};
const devPem = String(createPublicKey({ key: Buffer.from(DEV_PUBLIC_KEY, "base64"), format: "der", type: "spki" })
  .export({ type: "spki", format: "pem" }));

describe("Payment production configuration", () => {
  it("accepts unique credentials with the result relay", () => {
    expect(parseEnv({ ...production, ...relay }).CORE_WEBHOOK_URL).toBe(relay.CORE_WEBHOOK_URL);
  });

  it.each(Object.keys(relay))("requires %s in production and keeps the relay optional in development", (name) => {
    expect(() => parseEnv({ ...production, ...relay, [name]: "" })).toThrow(name);
    expect(() => parseEnv(production)).toThrow(name);
    expect(() => parseEnv({ ...production, NODE_ENV: "development" })).not.toThrow();
  });

  it.each([
    ["CORE_S2S_ED25519_PUBLIC_KEY", DEV_PUBLIC_KEY],
    ["CORE_S2S_ED25519_PUBLIC_KEY", devPem],
    ["CORE_S2S_ED25519_PUBLIC_KEY", devPem.replaceAll("\n", "\\n")],
    ["CORE_PAYMENT_API_KEY_HASH", DEV_KEY_HASH],
    ["CORE_PAYMENT_API_KEY_HASH", DEV_KEY_HASH.toUpperCase()],
    ["CORE_PAYMENT_EVENTS_API_KEY", "local-dev-payment-events-key"],
    ["CORE_WEBHOOK_HMAC_SECRET", "webhook-DO-NOT-USE-IN-PROD"],
    ["PAYMENT_EVENTS_SIGNING_KEY", DEV_PRIVATE_KEY],
  ])("rejects a development %s without echoing it", (name, value) => {
    let message = "";
    try { parseEnv({ ...production, ...relay, [name]: value }); } catch (error) { message = String(error); }
    expect(message).toContain(name);
    expect(message).not.toContain(value);
    expect(() => parseEnv({ ...production, ...relay, [name]: value, NODE_ENV: "development" })).not.toThrow();
  });
});
