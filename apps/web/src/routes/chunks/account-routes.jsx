import { AccountBookingsPage } from "../../features/account/bookings-page.jsx";
import { ConfirmEmailChangePage } from "../../features/account/confirm-email-page.jsx";
import { AccountProfilePage } from "../../features/account/profile-page.jsx";

export function AccountProfileRoute() {
  return <AccountProfilePage />;
}

export function AccountConfirmEmailRoute() {
  return <ConfirmEmailChangePage />;
}

/**
 * @param {{ hasBookingDetailRoute?: boolean }} [props]
 */
export function AccountBookingsRoute({ hasBookingDetailRoute = false } = {}) {
  return (
    <AccountBookingsPage hasBookingDetailRoute={hasBookingDetailRoute} />
  );
}
