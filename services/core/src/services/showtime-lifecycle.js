/**
 * Evaluate OPS-06 using the Core database clock comparisons from API design §5.4.
 * @param {string} action
 * @param {{status: string, reachedStart: boolean, reachedEnd: boolean, active: boolean, usableLayout: boolean}} showtime
 */
export function showtimeAction(action, showtime) {
  const deny = (reason) => ({ targetStatus: null, reason });
  if (action === "open_sales" && showtime.status === "draft") {
    if (showtime.reachedStart) return deny("cutoff");
    if (!showtime.active) return deny("archived_reference");
    if (!showtime.usableLayout) return deny("invalid_layout");
    return { targetStatus: "on_sale", reason: null };
  }
  if (action === "start" && showtime.status === "on_sale") {
    return showtime.reachedStart
      ? { targetStatus: "started", reason: null }
      : deny("too_early");
  }
  if (action === "complete" && showtime.status === "started") {
    return showtime.reachedEnd
      ? { targetStatus: "completed", reason: null }
      : deny("too_early");
  }
  return deny("invalid_state");
}

export const nextActionByStatus = {
  draft: "open_sales",
  on_sale: "start",
  started: "complete",
};

export const scheduleFields = ["movieId", "roomId", "scheduledStart", "format"];

export function isScheduleEditable(status) {
  return status === "draft" || status === "on_sale";
}
