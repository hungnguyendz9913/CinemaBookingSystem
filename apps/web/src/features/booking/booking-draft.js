export const initialDraft = {
  showtimeId: null,
  bookingId: null,
  version: null,
  locked: false,
  units: [],
  serverCounts: {},
  counts: {},
  serverContact: null,
  contact: null,
  dirtyCounts: false,
  dirtyContact: false,
  dirty: false,
  conflict: false,
};

export function bookingReducer(state, action) {
  switch (action.type) {
    case "RESET":
      return initialDraft;
    case "OPEN_SEATS":
      return state.showtimeId === action.showtimeId
        ? state
        : { ...initialDraft, showtimeId: action.showtimeId };
    case "ACCEPT_HOLD": {
      const { bookingId, bookingVersion, showtimeId, unitIds, locked } =
        action.hold;
      return {
        ...(bookingId === state.bookingId ? state : initialDraft),
        showtimeId,
        bookingId,
        version: bookingVersion,
        units: unitIds,
        locked: Boolean(locked),
        dirtyCounts: false,
        dirtyContact: false,
        dirty: false,
        conflict: false,
      };
    }
    case "SYNC_SERVER": {
      const b = action.booking;
      if (b.status !== "pending" || b.reviewStatus === "ineligible")
        return initialDraft;
      const serverCounts = Object.fromEntries(
        b.concessions.map((c) => [c.comboId, c.quantity]),
      );
      const serverContact = b.contact ?? null;
      const locked = Boolean(b.checkoutLocked);
      if (action.replace || locked || state.bookingId !== b.id) {
        return {
          showtimeId: b.showtime.id,
          bookingId: b.id,
          version: b.bookingVersion,
          locked,
          units: b.heldUnitIds ?? [],
          serverCounts,
          counts: serverCounts,
          serverContact,
          contact: serverContact,
          dirtyCounts: false,
          dirtyContact: false,
          dirty: false,
          conflict: false,
        };
      }
      const versionChanged =
        state.version !== null && state.version !== b.bookingVersion;
      if (state.dirty) {
        return {
          ...state,
          showtimeId: b.showtime.id,
          bookingId: b.id,
          version: b.bookingVersion,
          locked: false,
          units: b.heldUnitIds ?? [],
          serverCounts,
          counts: state.dirtyCounts ? state.counts : serverCounts,
          serverContact,
          contact: state.dirtyContact ? state.contact : serverContact,
          conflict: state.conflict || versionChanged,
        };
      }
      return {
        showtimeId: b.showtime.id,
        bookingId: b.id,
        version: b.bookingVersion,
        locked: false,
        units: b.heldUnitIds ?? [],
        serverCounts,
        counts: serverCounts,
        serverContact,
        contact: serverContact,
        dirtyCounts: false,
        dirtyContact: false,
        dirty: false,
        conflict: false,
      };
    }
    case "DISCARD_DRAFT":
      return {
        ...state,
        counts: state.serverCounts,
        contact: state.serverContact,
        dirtyCounts: false,
        dirtyContact: false,
        dirty: false,
        conflict: false,
      };
    case "ACKNOWLEDGE_CONFLICT":
      return { ...state, conflict: false };
    case "TOGGLE_SEAT": {
      if (
        state.locked ||
        (action.showtimeId !== state.showtimeId && state.showtimeId !== null)
      )
        return state;
      const units = state.units.includes(action.id)
        ? state.units.filter((id) => id !== action.id)
        : [...state.units, action.id];
      return { ...state, showtimeId: action.showtimeId, units };
    }
    case "SET_COMBO":
      if (state.locked) return state;
      return {
        ...state,
        counts: { ...state.counts, [action.id]: action.quantity },
        dirtyCounts: true,
        dirty: true,
      };
    case "EDIT_CONTACT":
      if (state.locked) return state;
      return {
        ...state,
        contact: action.contact,
        dirtyContact: true,
        dirty: true,
      };
    default:
      return state;
  }
}
