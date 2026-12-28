import { act, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { expect, it, vi } from "vitest";
import { PaymentCheckout } from "../../src/features/booking/payment-checkout.jsx";

vi.mock("../../src/features/auth/auth-context.jsx", () => ({
  useAuthSession: () => ({ user: null }),
}));

const code = "Legacy-R2-Code";
const booking = {
  id: "booking-id",
  status: "confirmed",
  bookingCode: code,
  showtime: {
    id: "showtime-id",
    movieTitle: "Mai",
    cinema: { name: "Riverside" },
    roomName: "Phòng 01",
    scheduledStart: "2026-12-25T12:30:00Z",
    bookable: true,
  },
  serverTime: "2026-12-25T11:00:00Z",
  holdExpiresAt: "2026-12-25T11:10:00Z",
  seatLabels: ["A1"],
};
const result = (value) => ({ kind: "ok", data: { value }, actorKey: "guest", bookingId: booking.id });

function renderResult(initial) {
  const loader = vi.fn().mockReturnValue(initial);
  const router = createMemoryRouter([{
    path: "/checkout/:bookingId/result",
    loader,
    element: <PaymentCheckout />,
    hydrateFallbackElement: <p>Đang tải</p>,
  }], { initialEntries: ["/checkout/booking-id/result"] });
  render(<RouterProvider router={router} />);
  return { loader, router };
}

it.each([
  { available: false, count: 0, emailStatus: "not_queued" },
  { available: true, count: 1, emailStatus: "submitted" },
])("renders the exact confirmed booking code when email status is $emailStatus", async (tickets) => {
  const { router } = renderResult(result({ ...booking, tickets }));
  expect(await screen.findByText(code)).toBeVisible();
  expect(router.state.location.pathname + router.state.location.search).not.toContain(code);
});

it("preserves the accessible fallback for a confirmed response without a code", async () => {
  renderResult(result({ ...booking, bookingCode: undefined }));
  expect(await screen.findByRole("heading", { name: "Đặt vé thành công" })).toBeVisible();
  expect(screen.getByText("Chưa có mã đặt chỗ")).toBeInTheDocument();
});

it.each(["pending", "expired", "cancelled", "denied"])("clears the code after a %s read", async (status) => {
  const { loader, router } = renderResult(result(booking));
  expect(await screen.findByText(code)).toBeVisible();
  loader.mockReturnValue(status === "denied" ? { kind: "denied" } : result({ ...booking, status }));
  await act(async () => router.revalidate());
  await waitFor(() => expect(screen.queryByText(code)).not.toBeInTheDocument());
  expect(screen.queryByText("Mã đặt chỗ")).not.toBeInTheDocument();
});
