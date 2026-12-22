import { createContext, useContext } from "react";

export const BookingContext = createContext(null);

export function useBookingDraft() {
  const context = useContext(BookingContext);
  if (!context) throw new Error("CheckoutShell / BookingProvider is required");
  return context;
}
