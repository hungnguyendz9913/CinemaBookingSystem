import { describe, expect, it } from "vitest";
import { showtimeAction } from "../../src/services/showtime-lifecycle.js";

const draft = {
  status: "draft",
  reachedStart: false,
  reachedEnd: false,
  active: true,
  usableLayout: true,
};

describe("Showtime lifecycle", () => {
  it.each([
    ["opens sales before start", "open_sales", {}, "on_sale", null],
    [
      "blocks sales at scheduled start",
      "open_sales",
      { reachedStart: true },
      null,
      "cutoff",
    ],
    [
      "blocks sales with archived catalog",
      "open_sales",
      { active: false },
      null,
      "archived_reference",
    ],
    [
      "blocks sales with unusable layout",
      "open_sales",
      { usableLayout: false },
      null,
      "invalid_layout",
    ],
    [
      "rejects skipping draft",
      "start",
      { reachedStart: true },
      null,
      "invalid_state",
    ],
    ["blocks early start", "start", { status: "on_sale" }, null, "too_early"],
    [
      "starts on reaching the start",
      "start",
      { status: "on_sale", reachedStart: true },
      "started",
      null,
    ],
    [
      "blocks early completion",
      "complete",
      { status: "started", reachedStart: true },
      null,
      "too_early",
    ],
    [
      "completes on reaching the end",
      "complete",
      { status: "started", reachedStart: true, reachedEnd: true },
      "completed",
      null,
    ],
    [
      "rejects reopening completed shows",
      "open_sales",
      { status: "completed" },
      null,
      "invalid_state",
    ],
  ])("%s", (_label, action, overrides, targetStatus, reason) => {
    expect(showtimeAction(action, { ...draft, ...overrides })).toEqual({
      targetStatus,
      reason,
    });
  });
});
