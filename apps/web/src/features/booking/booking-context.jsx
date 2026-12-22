import { useReducer } from "react";
import { Outlet } from "react-router";
import { bookingReducer, initialDraft } from "./booking-draft.js";
import { BookingContext } from "./use-booking-draft.js";

/**
 * Actor-scoped Flux provider (Context + useReducer) for booking draft state.
 * @param {{ children?: import("react").ReactNode }} [props]
 */
export function BookingProvider({ children = undefined } = {}) {
  const value = useReducer(bookingReducer, initialDraft);
  return (
    <BookingContext.Provider value={value}>
      {children ?? <Outlet />}
    </BookingContext.Provider>
  );
}
