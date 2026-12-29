import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { createAuthApi } from "../../src/features/auth/api.js";
import { AuthSessionProvider } from "../../src/features/auth/auth-context.jsx";
import { BookingProvider } from "../../src/features/booking/booking-context.jsx";
import { SeatSelectionRoute } from "../../src/features/booking/seat-selection.jsx";

const showtimeId = "edge-seats";
const path = `/showtimes/${showtimeId}`;
/** @type {import("../../src/features/auth/auth-reducer.js").AuthState} */
const guest = { status: "unauthenticated", user: null, accessToken: null, expiresAt: null, lastReason: null, refreshBlocked: false };
const hint = "Lựa chọn này để lại ghế lẻ trong dãy.";

afterEach(() => {
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

async function chooseSeats(seatCount, selected) {
  vi.stubGlobal("WebSocket", undefined);
  const serverTime = new Date().toISOString();
  const unitIds = selected.map((number) => `A${number}`);
  const units = Array.from({ length: seatCount }, (_, index) => ({
    unitId: `A${index + 1}`, seatType: "regular", status: "available",
    slots: [{ label: `A${index + 1}`, gridX: index, gridY: 0 }],
  }));
  const api = vi.fn(async (_url, options) => options.method === "POST"
    ? Response.json({ bookingId: "edge-booking", showtimeId, unitIds, serverTime,
      expiresAt: new Date(Date.parse(serverTime) + 600_000).toISOString() }, { status: 201 })
    : Response.json({ units, serverTime, seatVersion: "1", pricingStatus: "no_match",
      showtime: { id: showtimeId, bookable: true, movieTitle: "Phim", cinema: { name: "Rạp" },
        roomName: "Phòng", scheduledStart: new Date(Date.parse(serverTime) + 3_600_000).toISOString() } }));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[`${path}/seats`]}>
        <AuthSessionProvider initialState={guest} authApi={createAuthApi(api)} skipBootstrap>
          <BookingProvider>
            <Routes><Route path="/showtimes/:showtimeId/seats" element={<SeatSelectionRoute />} /></Routes>
          </BookingProvider>
        </AuthSessionProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );

  await screen.findByText("Đang cập nhật định kỳ");
  for (const id of unitIds) fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${id},`) }));
  return { api, unitIds, submit: screen.getByRole("button", { name: "Giữ ghế" }) };
}

it.each([[4, [1, 2, 3]], [4, [2, 3, 4]], [5, [2, 3, 4, 5]]])(
  "submits an unavoidable edge selection in a row of %i seats (%j)", async (count, seats) => {
    const { api, unitIds, submit } = await chooseSeats(count, seats);
    expect(submit).toBeEnabled();
    expect(screen.queryByText(hint)).not.toBeInTheDocument();
    fireEvent.click(submit);
    expect(await screen.findByText("Thời gian giữ ghế")).toBeVisible();
    expect(api).toHaveBeenCalledWith(`/api/v1${path}/holds`, expect.objectContaining({
      method: "POST", body: JSON.stringify({ unitIds }),
    }));
  },
);

it.each([[4, [1, 2, 4]], [5, [2, 3, 4]], [5, [2, 3]]])(
  "blocks a prohibited selection in a row of %i seats (%j)", async (count, seats) => {
    const { api, submit } = await chooseSeats(count, seats);
    expect(submit).toBeDisabled();
    expect(screen.getByText(hint)).toBeVisible();
    expect(api.mock.calls.some(([, options]) => options.method === "POST")).toBe(false);
  },
);
