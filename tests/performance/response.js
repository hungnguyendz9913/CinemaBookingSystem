const showtimesPath = "/api/v1/showtimes";
const sameDayOffsetMs = 7 * 60 * 60 * 1000; // Asia/Ho_Chi_Minh for the benchmark fixture dates.

export function requestPath(config, showtimeId) {
  if (config.endpoint === "seats") {
    return `${showtimesPath}/${encodeURIComponent(showtimeId)}/seats`;
  }
  const { movieId, date, cinemaClusterId, page, pageSize } = config.query;
  const pairs = Object.entries({ movieId, date, cinemaClusterId, page, pageSize });
  const query = pairs.filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join("&");
  return `${showtimesPath}?${query}`;
}

function matchesList(data, query) {
  return data?.page === query.page &&
    data.pageSize === query.pageSize &&
    Array.isArray(data.items) &&
    data.items.length > 0 &&
    data.items.length <= query.pageSize &&
    Number.isSafeInteger(data.totalItems) &&
    data.totalItems >= data.items.length &&
    data.items.every((item) => {
      const localStart = new Date(Date.parse(item?.scheduledStart) + sameDayOffsetMs);
      return typeof item?.id === "string" && item.id.length > 0 &&
        item.movieId === query.movieId &&
        typeof item.cinema?.id === "string" &&
        (!query.cinemaClusterId || item.cinema.id === query.cinemaClusterId) &&
        Number.isFinite(localStart.getTime()) &&
        localStart.toISOString().slice(0, 10) === query.date;
    });
}

function matchesSnapshot(data, showtimeId) {
  return typeof showtimeId === "string" && data?.showtime?.id === showtimeId &&
    typeof data?.seatVersion === "string" && /^\d+$/.test(data.seatVersion) &&
    Array.isArray(data.units) && data.units.length > 0 &&
    data.units.every((unit) => typeof unit?.unitId === "string" && unit.unitId.length > 0);
}

export function evaluateResponse(config, status, body, showtimeId) {
  if (status !== 200) {
    return { valid: false, httpFailed: true, contentFailed: false, rateLimited: status === 429 };
  }
  let data;
  try {
    data = JSON.parse(body);
  } catch {
    return { valid: false, httpFailed: false, contentFailed: true, rateLimited: false };
  }
  const valid = config.endpoint === "showtimes"
    ? matchesList(data, config.query)
    : matchesSnapshot(data, showtimeId);
  return { valid, httpFailed: false, contentFailed: !valid, rateLimited: false };
}
