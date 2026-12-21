import { ipKeyGenerator } from "express-rate-limit";
import { WebSocket, WebSocketServer } from "ws";
import { z } from "zod";
import { readPublicSeatSnapshot } from "../repositories/showtime-repository.js";

const channel = "cinema_seat_availability";
const messageSchema = z.strictObject({ type: z.enum(["subscribe", "unsubscribe"]), showtimeId: z.uuid() });

/** @typedef {Awaited<ReturnType<typeof readPublicSeatSnapshot>>} Snapshot */

/** @param {Snapshot} previous @param {Snapshot} next */
function seatChanges(previous, next) {
  if (previous.seatVersion === next.seatVersion) return [];
  const before = new Map(previous.units.map((unit) => [unit.unitId, unit.status]));
  if (next.units.length !== before.size || next.units.some((unit) => !before.has(unit.unitId))) return null;
  return next.units.filter((unit) => before.get(unit.unitId) !== unit.status)
    .map(({ unitId, status }) => ({ unitId, status }));
}

/**
 * Core's public feed. PostgreSQL releases trigger notifications only after commit.
 * @param {import("node:http").Server} server
 * @param {{db: import("knex").Knex, config: ReturnType<import("../config/env.js").parseEnv>, logger: import("pino").Logger}} deps
 */
export async function attachSeatFeed(server, { db, config, logger }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  const origins = new Set(config.CORS_ALLOWED_ORIGINS);
  /** @type {Map<WebSocket, Snapshot>} */
  const subscriptions = new Map();
  const connections = new Map();
  const refreshes = new Map();
  const responsive = new WeakSet();
  let stopped = false;
  let reconnectTimer;
  let listener = null;

  function send(socket, message) {
    if (socket.readyState === WebSocket.OPEN) {
      if (socket.bufferedAmount > 64 * 1024) socket.terminate();
      else socket.send(JSON.stringify(message));
    }
  }

  async function refresh(showtimeId) {
    const clients = [...subscriptions].filter(([, snapshot]) => snapshot.showtime.id === showtimeId);
    if (!clients.length) return;
    let snapshot;
    try {
      snapshot = await readPublicSeatSnapshot(db, showtimeId);
    } catch (error) {
      if (error?.statusCode !== 404) throw error;
      for (const [socket, prior] of clients) {
        if (subscriptions.get(socket) !== prior) continue;
        subscriptions.delete(socket);
        send(socket, { type: "error", code: "SHOWTIME_UNAVAILABLE" });
        socket.close(1008);
      }
      return;
    }
    for (const [socket, prior] of clients) {
      if (subscriptions.get(socket) !== prior || snapshot.seatVersion === prior.seatVersion) continue;
      const changes = seatChanges(prior, snapshot);
      if (changes === null) {
        subscriptions.delete(socket);
        send(socket, { type: "error", code: "RESYNC_REQUIRED" });
      } else {
        subscriptions.set(socket, snapshot);
        send(socket, { type: "seatAvailabilityChanged", showtimeId, seatVersion: snapshot.seatVersion, changes });
      }
    }
  }

  function scheduleRefresh(showtimeId) {
    if (stopped || refreshes.has(showtimeId)) {
      if (refreshes.has(showtimeId)) refreshes.get(showtimeId).dirty = true;
      return;
    }
    const state = { dirty: false };
    refreshes.set(showtimeId, state);
    void refresh(showtimeId).catch((error) => {
      logger.error({ err: error }, "Seat feed refresh failed");
      for (const [socket, snapshot] of subscriptions) {
        if (snapshot.showtime.id === showtimeId) socket.close(1011);
      }
    }).finally(() => {
      refreshes.delete(showtimeId);
      if (state.dirty) scheduleRefresh(showtimeId);
    });
  }

  function notified(notification) {
    if (notification.channel === channel && notification.payload) scheduleRefresh(notification.payload);
  }

  function disconnected(connection) {
    if (connection !== listener || stopped) return;
    listener = null;
    connection.removeListener("notification", notified);
    void db.client.releaseConnection(connection).catch(() => {});
    for (const socket of wss.clients) socket.close(1011);
    scheduleReconnect();
  }

  async function connect() {
    const connection = await db.client.acquireConnection();
    if (stopped) {
      await db.client.releaseConnection(connection);
      return;
    }
    listener = connection;
    listener.on("notification", notified);
    listener.once("error", () => disconnected(connection));
    listener.once("end", () => disconnected(connection));
    try {
      await listener.query(`LISTEN ${channel}`);
    } catch (error) {
      disconnected(connection);
      throw error;
    }
  }

  function scheduleReconnect() {
    if (stopped || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void connect().catch(() => scheduleReconnect());
    }, 1000);
    reconnectTimer.unref();
  }

  function upgrade(request, socket, head) {
    const reject = (line) => socket.end(`HTTP/1.1 ${line}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    if (request.url !== "/ws") return reject("404 Not Found");
    if (!origins.has(request.headers.origin)) return reject("403 Forbidden");
    if (!listener) return reject("503 Service Unavailable");
    const forwarded = String(request.headers["x-forwarded-for"] ?? "").split(",").map((entry) => entry.trim()).filter(Boolean);
    const proxyIp = config.TRUST_PROXY_HOPS > 0 ? forwarded.at(-config.TRUST_PROXY_HOPS) : null;
    const ip = ipKeyGenerator(proxyIp || request.socket.remoteAddress || "127.0.0.1");
    if ((connections.get(ip) ?? 0) >= config.SEAT_FEED_IP_MAX) return reject("429 Too Many Requests");
    wss.handleUpgrade(request, socket, head, (client) => {
      connections.set(ip, (connections.get(ip) ?? 0) + 1);
      let windowStart = Date.now();
      let messages = 0;
      let generation = 0;
      let target = null;
      responsive.add(client);
      client.on("pong", () => responsive.add(client));
      client.on("error", () => client.terminate());
      client.on("close", () => {
        subscriptions.delete(client);
        const count = connections.get(ip) - 1;
        if (count) connections.set(ip, count);
        else connections.delete(ip);
      });
      client.on("message", async (data, binary) => {
        if (Date.now() - windowStart >= 60_000) {
          windowStart = Date.now();
          messages = 0;
        }
        if (++messages > config.SEAT_FEED_MESSAGE_MAX) return client.close(1008);
        let parsed;
        try {
          parsed = !binary && messageSchema.safeParse(JSON.parse(String(data)));
        } catch {
          // Malformed messages receive the standard public feed error.
        }
        if (!parsed?.success) return send(client, { type: "error", code: "INVALID_MESSAGE" });
        const { type, showtimeId } = parsed.data;
        if (type === "unsubscribe" && target !== showtimeId) return;
        const requestGeneration = ++generation;
        subscriptions.delete(client);
        target = type === "subscribe" ? showtimeId : null;
        if (!target) return;
        try {
          const snapshot = await readPublicSeatSnapshot(db, showtimeId);
          if (requestGeneration !== generation || client.readyState !== WebSocket.OPEN) return;
          subscriptions.set(client, snapshot);
          send(client, { type: "subscribed", showtimeId });
          scheduleRefresh(showtimeId);
        } catch (error) {
          if (requestGeneration !== generation) return;
          if (error?.statusCode === 404) send(client, { type: "error", code: "SHOWTIME_UNAVAILABLE" });
          else client.close(1011);
        }
      });
    });
  }

  server.on("upgrade", upgrade);
  await connect().catch((err) => {
    logger.error({ err }, "Seat feed notification listener unavailable");
    scheduleReconnect();
  });
  const interval = setInterval(() => {
    for (const socket of wss.clients) {
      if (!responsive.delete(socket)) socket.terminate();
      else if (socket.readyState === WebSocket.OPEN) socket.ping();
    }
    for (const showtimeId of new Set([...subscriptions.values()].map((snapshot) => snapshot.showtime.id))) scheduleRefresh(showtimeId);
  }, 10_000);
  interval.unref();

  return async () => {
    stopped = true;
    clearInterval(interval);
    clearTimeout(reconnectTimer);
    server.off("upgrade", upgrade);
    for (const socket of wss.clients) socket.terminate();
    wss.close();
    if (listener) {
      listener.removeListener("notification", notified);
      try {
        await listener.query(`UNLISTEN ${channel}`);
      } finally {
        await db.client.releaseConnection(listener);
      }
    }
  };
}
