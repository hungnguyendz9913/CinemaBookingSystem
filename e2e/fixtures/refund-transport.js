import { createServer } from "node:http";

const mode = process.env.REFUND_E2E_MODE;
if (!["recover", "hold-lookup"].includes(mode)) {
  throw new Error("Invalid refund fixture mode");
}

const compensationPath = "/api/v1/internal/payment-compensations";
const eventPath = "/api/v1/internal/payment-events";
const state = { operationId: null, submits: 0, recovered: false, heldResults: 0, completionReceipts: [] };
let releaseResult = false;

createServer(async (req, res) => {
  if (req.url === "/fixture/refund" && req.method === "GET") {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(state));
    return;
  }
  if (req.url === "/fixture/refund/release" && req.method === "POST" && mode === "recover") {
    releaseResult = true;
    res.writeHead(204).end();
    return;
  }
  if (!req.url?.startsWith("/api/v1/internal/")) {
    res.writeHead(404).end();
    return;
  }

  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const headers = new Headers();
    for (const name of ["authorization", "content-type", "x-api-key", "x-request-id", "x-timestamp", "x-event-id", "x-signature"]) {
      const value = req.headers[name];
      if (typeof value === "string") headers.set(name, value);
    }
    const forward = (origin) => fetch(new URL(req.url, origin), {
      method: req.method, headers, body: body.length > 0 ? body : undefined,
      signal: AbortSignal.timeout(4500), redirect: "error",
    });
    const paymentResult = req.url === eventPath;
    const refundResult = paymentResult && JSON.parse(body.toString()).type === "payment_compensation_result";
    if (refundResult && !releaseResult) {
      state.heldResults++;
      res.writeHead(503, mode === "recover" ? { "Retry-After": "25" } : {}).end();
      return;
    }
    const recoveryRead = req.method === "GET" && req.url === `${compensationPath}/${state.operationId}`;
    if (recoveryRead && mode === "hold-lookup") {
      res.writeHead(503).end();
      return;
    }

    const origin = paymentResult ? "http://core:4000" : "http://payment:4001";
    const response = await forward(origin);
    if (recoveryRead && response.status === 200) {
      state.recovered = (await response.clone().json()).operationId === state.operationId;
    }
    if (req.url === compensationPath && req.method === "POST" && response.status === 202) {
      state.operationId = JSON.parse(body.toString()).operationId;
      state.submits++;
      if (state.submits === 1) {
        await response.body?.cancel();
        res.destroy(); // Payment accepted the command. Core loses the acknowledgement.
        return;
      }
    }
    if (refundResult && response.status === 204) {
      const duplicate = await forward(origin);
      await duplicate.body?.cancel();
      state.completionReceipts.push(response.status, duplicate.status);
    }
    for (const name of ["content-type", "retry-after"]) {
      const value = response.headers.get(name);
      if (value !== null) res.setHeader(name, value);
    }
    res.writeHead(response.status).end(Buffer.from(await response.arrayBuffer()));
  } catch {
    res.writeHead(503).end();
  }
}).listen(4011);
