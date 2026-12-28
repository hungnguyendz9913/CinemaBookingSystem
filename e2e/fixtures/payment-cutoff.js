import { createServer } from "node:http";
import pg from "pg";

// Isolated fixture. Let real Payment settle the charge before expiring its Core hold.
const db = new pg.Pool({ connectionString: process.env.CORE_DATABASE_URL });
const lookupPath = "/api/v1/internal/payment-attempts/by-operation/";

createServer(async (request, response) => {
  if (!request.url?.startsWith("/api/v1/internal/payment-")) {
    response.writeHead(404).end();
    return;
  }
  try {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const headers = new Headers();
    for (const name of ["authorization", "content-type", "x-api-key", "x-request-id"]) {
      const value = request.headers[name];
      if (typeof value === "string") headers.set(name, value);
    }
    const body = Buffer.concat(chunks);
    const upstream = await fetch(new URL(request.url, "http://payment:4001"), {
      method: request.method, headers, body: body.length ? body : undefined,
      signal: AbortSignal.timeout(4000), redirect: "error",
    });
    const wire = Buffer.from(await upstream.arrayBuffer());
    if (request.method === "GET" && request.url.startsWith(lookupPath) && upstream.ok) {
      const payment = JSON.parse(wire.toString());
      if (payment.status === "succeeded") {
        await db.query(`UPDATE seat_reservations
          SET expires_at = clock_timestamp()
          WHERE booking_id = $1 AND status = 'active' AND expires_at > clock_timestamp()`, [payment.bookingId]);
      }
    }
    for (const name of ["content-type", "retry-after"]) {
      const value = upstream.headers.get(name);
      if (value !== null) response.setHeader(name, value);
    }
    response.writeHead(upstream.status).end(wire);
  } catch {
    response.writeHead(503).end();
  }
}).listen(4012);
