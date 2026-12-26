import { useState } from "react";
import { Outlet } from "react-router";
import { useAuthSession } from "../auth/auth-context.jsx";
import { CodeFilterContext } from "./data.js";

function BookingCodeScope() {
  const [bookingCode, setBookingCode] = useState("");
  return (
    <CodeFilterContext.Provider value={{ bookingCode, setBookingCode }}>
      <Outlet />
    </CodeFilterContext.Provider>
  );
}

export function OperationalBookingsLayout() {
  const { user } = useAuthSession();
  return <BookingCodeScope key={`${user?.id}:${user?.role}:${user?.cinemaClusterId}`} />;
}
