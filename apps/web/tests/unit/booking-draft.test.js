import { it, describe, expect } from "vitest";
import {
  bookingReducer as reduce,
  initialDraft,
} from "../../src/features/booking/booking-draft.js";
const view = {
  id: "a",
  showtime: { id: "s" },
  bookingVersion: "1",
  status: "pending",
  heldUnitIds: ["u"],
  concessions: [{ comboId: "x", quantity: 2 }],
  contact: null,
};
const sync = (booking = view) => ({ type: "SYNC_SERVER", booking });
const change = { type: "SET_COMBO", id: "x", quantity: 4 };
const draft = () => reduce(initialDraft, sync());
describe("booking draft", () => {
  it("hydrates held units and combos", () =>
    expect(draft()).toMatchObject({
      units: ["u"],
      counts: { x: 2 },
      dirty: false,
    }));
  it("toggles seats before a hold", () =>
    expect(
      reduce(initialDraft, { type: "TOGGLE_SEAT", id: "b", showtimeId: "s" })
        .units,
    ).toEqual(["b"]));
  it("adopts an accepted hold", () =>
    expect(
      reduce(initialDraft, {
        type: "ACCEPT_HOLD",
        hold: { bookingId: "a", showtimeId: "s", unitIds: ["u"] },
      }).units,
    ).toEqual(["u"]));
  it("records contact changes", () =>
    expect(
      reduce(draft(), { type: "EDIT_CONTACT", contact: { fullName: "An" } })
        .contact.fullName,
    ).toBe("An"));
  it("marks modified quantities", () =>
    expect(reduce(draft(), change)).toMatchObject({
      counts: { x: 4 },
      dirty: true,
    }));
  it("preserves local input on an unchanged refresh", () =>
    expect(reduce(reduce(draft(), change), sync()).counts.x).toBe(4));
  it("preserves unsaved combo edits and flags conflict when server version changes", () => {
    const edited = reduce(draft(), change);
    const merged = reduce(
      edited,
      sync({ ...view, bookingVersion: "2", concessions: [{ comboId: "x", quantity: 1 }] }),
    );
    expect(merged).toMatchObject({
      version: "2",
      counts: { x: 4 },
      serverCounts: { x: 1 },
      dirty: true,
      dirtyCounts: true,
      conflict: true,
    });
  });
  it("preserves unsaved contact edits and flags conflict when another tab updates combos", () => {
    const initial = reduce(
      initialDraft,
      sync({ ...view, contact: { fullName: "An", email: "an@example.test", phone: null } }),
    );
    const edited = reduce(initial, {
      type: "EDIT_CONTACT",
      contact: { fullName: "An Local", email: "an@example.test", phone: null },
    });
    const merged = reduce(
      edited,
      sync({
        ...view,
        bookingVersion: "2",
        concessions: [{ comboId: "x", quantity: 3 }],
        contact: { fullName: "An", email: "an@example.test", phone: null },
      }),
    );
    expect(merged).toMatchObject({
      version: "2",
      contact: { fullName: "An Local", email: "an@example.test", phone: null },
      serverContact: { fullName: "An", email: "an@example.test", phone: null },
      counts: { x: 3 },
      dirty: true,
      dirtyContact: true,
      dirtyCounts: false,
      conflict: true,
    });
  });
  it("replaces draft cleanly on version change when no local edits exist or on explicit discard/replace", () => {
    const cleanUpdated = reduce(
      draft(),
      sync({ ...view, bookingVersion: "2", concessions: [{ comboId: "x", quantity: 5 }] }),
    );
    expect(cleanUpdated).toMatchObject({
      version: "2",
      counts: { x: 5 },
      dirty: false,
      conflict: false,
    });
    const conflicted = reduce(
      reduce(draft(), change),
      sync({ ...view, bookingVersion: "2", concessions: [{ comboId: "x", quantity: 5 }] }),
    );
    expect(reduce(conflicted, { type: "DISCARD_DRAFT" })).toMatchObject({
      counts: { x: 5 },
      dirty: false,
      dirtyCounts: false,
      dirtyContact: false,
      conflict: false,
    });
    expect(
      reduce(conflicted, {
        type: "SYNC_SERVER",
        booking: { ...view, bookingVersion: "2", concessions: [{ comboId: "x", quantity: 5 }] },
        replace: true,
      }),
    ).toMatchObject({
      counts: { x: 5 },
      dirty: false,
      conflict: false,
    });
  });
  it("rejects changes and clears unsaved edits after the server lock", () => {
    const edited = reduce(draft(), change);
    const locked = reduce(edited, sync({ ...view, bookingVersion: "2", checkoutLocked: true }));
    expect(locked).toMatchObject({ locked: true, dirty: false, conflict: false, counts: { x: 2 } });
    for (const action of [
      change,
      { type: "EDIT_CONTACT", contact: {} },
      { type: "TOGGLE_SEAT", showtimeId: "s", id: "v" },
    ])
      expect(reduce(locked, action)).toBe(locked);
  });
  it("clears private fields on expiry", () =>
    expect(reduce(draft(), sync({ ...view, status: "expired" }))).toEqual(
      initialDraft,
    ));
  it("resets when changing showtime", () =>
    expect(
      reduce(draft(), { type: "OPEN_SEATS", showtimeId: "other" }),
    ).toMatchObject({ units: [], bookingId: null }));
});
