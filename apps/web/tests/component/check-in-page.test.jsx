import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
import { AuthSessionProvider } from "../../src/features/auth/auth-context.jsx";
import { createAuthApi } from "../../src/features/auth/api.js";
import { createAppRoutes } from "../../src/routes/router.jsx";

const SHOWTIME_ID = "93333333-3333-4333-8333-333333333333";
const CLUSTER_Q1 = "11111111-1111-4111-8111-111111111111";
const STAFF_ID = "aaaa2222-2222-4222-8222-222222222222";
const CHECK_IN_PATH = `/operations/showtimes/${SHOWTIME_ID}/check-in`;

const FUTURE_START = new Date(Date.now() + 2 * 3_600_000).toISOString();
const FUTURE_END = new Date(Date.now() + 4 * 3_600_000).toISOString();

const SAMPLE_SHOWTIME = {
  id: SHOWTIME_ID,
  movie: { id: "cccc1111-1111-4111-8111-111111111111", title: "Dòng Sông Ký Ức" },
  cinema: { id: CLUSTER_Q1, name: "Cinema Quận 1" },
  room: { id: "d1111111-1111-4111-8111-111111111111", name: "Phòng 01" },
  scheduledStart: FUTURE_START,
  scheduledEnd: FUTURE_END,
  format: "2d",
  status: "on_sale",
  canEdit: false,
  allowedActions: [],
};

const SAMPLE_AUDIENCE_ITEMS = [
  {
    ticketId: "d1111111-1111-4111-8111-000000000001",
    bookingId: "b1111111-1111-4111-8111-111111111111",
    seatLabels: ["B1"],
    seatType: "regular",
    status: "valid",
    maskedName: "N*** K***",
    maskedEmail: "c***@cinema.local",
    issuedAt: "2026-12-20T09:00:00Z",
    checkedInAt: null,
    checkedInBy: null,
  },
  {
    ticketId: "d1111111-1111-4111-8111-000000000002",
    bookingId: "b1111111-1111-4111-8111-111111111111",
    seatLabels: ["D1", "D2"],
    seatType: "couple",
    status: "valid",
    maskedName: "N*** K***",
    maskedEmail: "c***@cinema.local",
    issuedAt: "2026-12-20T09:01:00Z",
    checkedInAt: null,
    checkedInBy: null,
  },
];

/** @param {{ role?: "customer" | "staff" | "manager" | "admin", fetchImpl?: any, path?: string }} [options] */
function renderCheckInRoute({
  role = ROLES.STAFF,
  fetchImpl,
  path = CHECK_IN_PATH,
} = {}) {
  const impl =
    fetchImpl ??
    vi.fn(async (url) => {
      if (String(url).includes("/audience")) {
        return Response.json({
          items: SAMPLE_AUDIENCE_ITEMS,
          page: 1,
          pageSize: 20,
          totalItems: SAMPLE_AUDIENCE_ITEMS.length,
        });
      }
      if (String(url).endsWith(`/operations/showtimes/${SHOWTIME_ID}`)) {
        return Response.json(SAMPLE_SHOWTIME);
      }
      return Response.json({}, { status: 404 });
    });

  vi.stubGlobal("fetch", impl);
  const router = createMemoryRouter(createAppRoutes(), {
    initialEntries: [path],
  });
  /** @type {import("../../src/features/auth/auth-reducer.js").AuthState} */
  const initialState = {
    status: "authenticated",
    accessToken: "test-access-token",
    expiresAt: Date.now() + 600_000,
    user: {
      id: STAFF_ID,
      fullName: "Trần Nhân Viên Q1",
      email: "staff.q1@cinema.local",
      role,
      cinemaClusterId: role === ROLES.ADMIN ? null : CLUSTER_Q1,
    },
    lastReason: null,
    refreshBlocked: false,
  };

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  render(
    <QueryClientProvider client={queryClient}>
      <AuthSessionProvider
        initialState={initialState}
        authApi={createAuthApi(impl)}
        skipBootstrap
      >
        <RouterProvider router={router} />
      </AuthSessionProvider>
    </QueryClientProvider>,
  );

  return { router, fetchMock: impl };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SCR-OPS-04 audience list & QR check-in page", () => {
  it("renders showtime context, paginated audience table with Couple 1-row projection, and no raw QR tokens", async () => {
    renderCheckInRoute();

    expect(
      await screen.findByRole("heading", { name: /Soát vé QR & danh sách khán giả/i }),
    ).toBeVisible();
    expect(await screen.findByText(/Dòng Sông Ký Ức/)).toBeVisible();
    expect(screen.queryByText("SCR-OPS-04")).not.toBeInTheDocument();
    expect(await screen.findByText("D1, D2")).toBeVisible();
    expect(screen.getByText(/Ghế đôi • 1 mã QR cho cả cặp ghế/)).toBeVisible();
    expect(screen.queryByText("Ghế thường")).not.toBeInTheDocument();
    expect(screen.queryByText(/Ngoài khung giờ soát vé/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Mã QR vé/i)).toHaveFocus();
    expect(screen.getAllByText("Hợp lệ").length).toBeGreaterThanOrEqual(2);
    expect(document.body.textContent).not.toContain("tkt_");
  });

  it("prompts locally on incomplete QR input (ADMISSION-02) without sending OPS-11 and clears on Escape", async () => {
    const { fetchMock } = renderCheckInRoute();
    const qrInput = await screen.findByLabelText(/Mã QR vé/i);
    fireEvent.change(qrInput, { target: { value: "tkt_partial" } });
    fireEvent.keyDown(qrInput, { key: "Escape" });
    expect(qrInput).toHaveValue("");

    fireEvent.change(qrInput, { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: /Xác nhận soát vé/i }));

    expect(await screen.findByText(/Thiếu mã QR/i)).toBeVisible();
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).includes("/check-in")),
    ).toBe(false);
  });

  it("admits a Couple ticket (ADMISSION-04), refreshes audience list, restores focus, and offers no undo or booking cancellation", async () => {
    let checkedIn = false;
    const fetchMock = vi.fn(async (url, init) => {
      if (String(url).includes("/check-in") && init?.method === "POST") {
        expect(init.headers?.["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/i);
        checkedIn = true;
        return Response.json({
          ticketId: SAMPLE_AUDIENCE_ITEMS[1].ticketId,
          bookingId: SAMPLE_AUDIENCE_ITEMS[1].bookingId,
          showtimeId: SHOWTIME_ID,
          seatLabels: ["D1", "D2"],
          seatType: "couple",
          status: "checked_in",
          checkedInAt: "2026-12-20T11:45:00Z",
          checkedInBy: { id: STAFF_ID, fullName: "Trần Nhân Viên Q1" },
          replayed: false,
        });
      }
      if (String(url).includes("/audience")) {
        const items = SAMPLE_AUDIENCE_ITEMS.map((item, idx) =>
          idx === 1 && checkedIn
            ? {
                ...item,
                status: "checked_in",
                checkedInAt: "2026-12-20T11:45:00Z",
                checkedInBy: { id: STAFF_ID, fullName: "Trần Nhân Viên Q1" },
              }
            : item,
        );
        return Response.json({ items, page: 1, pageSize: 20, totalItems: 2 });
      }
      if (String(url).endsWith(`/operations/showtimes/${SHOWTIME_ID}`)) {
        return Response.json(SAMPLE_SHOWTIME);
      }
      return Response.json({}, { status: 404 });
    });

    renderCheckInRoute({ fetchImpl: fetchMock });

    const qrInput = await screen.findByLabelText(/Mã QR vé/i);
    fireEvent.change(qrInput, { target: { value: "tkt_couple_valid" } });
    fireEvent.submit(qrInput.closest("form"));

    const resultPanel = await screen.findByRole("region", {
      name: /Kết quả soát vé/i,
    });
    expect(within(resultPanel).getByText(/Đã soát vé/)).toBeVisible();
    expect(within(resultPanel).getByText(/D1, D2/)).toBeVisible();
    expect(within(resultPanel).getByText(/Trần Nhân Viên Q1/)).toBeVisible();

    expect(
      screen.queryByRole("button", { name: /hoàn tác|hủy đặt chỗ|hủy soát/i }),
    ).not.toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByLabelText(/Mã QR vé/i)).toHaveValue("");
      expect(screen.getByLabelText(/Mã QR vé/i)).toHaveFocus();
    });
  });

  it("renders labelled rejection feedback for duplicate, invalid, wrong-showtime, cancelled, cutoff, and 429 rate limits", async () => {
    const errorCases = [
      {
        status: 409,
        code: ERROR_CODES.TICKET_ALREADY_CHECKED_IN,
        details: [
          { field: "checkedInAt", message: "2026-12-20T11:15:00Z" },
          { field: "checkedInBy", message: "Lê Quản Lý Q1" },
          { field: "seatLabels", message: "B1" },
        ],
        expectedBadge: /Đã soát trước đó/i,
        expectedText: /Lê Quản Lý Q1/i,
      },
      {
        status: 422,
        code: ERROR_CODES.TICKET_INVALID,
        expectedBadge: /Vé không hợp lệ/i,
      },
      {
        status: 409,
        code: ERROR_CODES.TICKET_WRONG_SHOWTIME,
        expectedBadge: /Sai suất chiếu/i,
      },
      {
        status: 409,
        code: ERROR_CODES.TICKET_CANCELLED,
        expectedBadge: /Vé đã hủy/i,
      },
      {
        status: 409,
        code: ERROR_CODES.SHOWTIME_CLOSED,
        expectedBadge: /Hết giờ soát vé/i,
      },
      {
        status: 429,
        code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
        retryAfter: "30",
        expectedBadge: /Tạm giới hạn quét/i,
        expectedText: /30 giây/i,
      },
    ];

    let caseIdx = 0;
    const fetchMock = vi.fn(async (url, init) => {
      if (String(url).includes("/check-in") && init?.method === "POST") {
        const current = errorCases[caseIdx++];
        return Response.json(
          {
            code: current.code,
            message: "Rejected",
            requestId: "req-err",
            details: current.details,
          },
          {
            status: current.status,
            headers: current.retryAfter
              ? { "Retry-After": current.retryAfter }
              : undefined,
          },
        );
      }
      if (String(url).includes("/audience")) {
        return Response.json({ items: [], page: 1, pageSize: 20, totalItems: 0 });
      }
      return Response.json(SAMPLE_SHOWTIME);
    });

    renderCheckInRoute({ fetchImpl: fetchMock });

    for (const errCase of errorCases) {
      const qrInput = await screen.findByLabelText(/Mã QR vé/i);
      fireEvent.change(qrInput, { target: { value: "tkt_probe" } });
      fireEvent.click(screen.getByRole("button", { name: /Xác nhận soát vé/i }));

      const panel = await screen.findByRole("region", { name: /Kết quả soát vé/i });
      expect(within(panel).getByText(errCase.expectedBadge)).toBeVisible();
      if (errCase.expectedText) {
        expect(within(panel).getByText(errCase.expectedText)).toBeVisible();
      }
      expect(within(panel).queryByText(/Soát vé thành công/i)).not.toBeInTheDocument();
    }
  });

  it("handles timeout (ADMISSION-10) and reconciles using the exact pending Idempotency-Key", async () => {
    const sentKeys = [];
    let attempt = 0;
    const fetchMock = vi.fn(async (url, init) => {
      if (String(url).includes("/check-in") && init?.method === "POST") {
        sentKeys.push(init.headers["Idempotency-Key"]);
        attempt += 1;
        if (attempt === 1) {
          throw new TypeError("Network timeout");
        }
        return Response.json({
          ticketId: SAMPLE_AUDIENCE_ITEMS[0].ticketId,
          bookingId: SAMPLE_AUDIENCE_ITEMS[0].bookingId,
          showtimeId: SHOWTIME_ID,
          seatLabels: ["B1"],
          seatType: "regular",
          status: "checked_in",
          checkedInAt: "2026-12-20T11:45:00Z",
          checkedInBy: { id: STAFF_ID, fullName: "Trần Nhân Viên Q1" },
          replayed: true,
        });
      }
      if (String(url).includes("/audience")) {
        return Response.json({
          items: SAMPLE_AUDIENCE_ITEMS,
          page: 1,
          pageSize: 20,
          totalItems: 2,
        });
      }
      return Response.json(SAMPLE_SHOWTIME);
    });

    renderCheckInRoute({ fetchImpl: fetchMock });

    const qrInput = await screen.findByLabelText(/Mã QR vé/i);
    fireEvent.change(qrInput, { target: { value: "tkt_timeout_1" } });
    fireEvent.click(screen.getByRole("button", { name: /Xác nhận soát vé/i }));

    const reconcileBtn = await screen.findByRole("button", {
      name: /Kiểm tra lại trạng thái/i,
    });
    expect(screen.getByText(/Chưa rõ kết quả/i)).toBeVisible();

    fireEvent.click(reconcileBtn);

    expect(
      await screen.findByText(/Đã xác nhận vé đã được soát trước đó/i),
    ).toBeVisible();
    expect(sentKeys).toHaveLength(2);
    expect(sentKeys[0]).toMatch(/^[0-9a-f-]{36}$/i);
    expect(sentKeys[0]).toBe(sentKeys[1]);
  });

  it("supports empty audience list, status/q filters, and safe 404 for cross-cluster showtime", async () => {
    const fetchMock = vi.fn(async (url) => {
      const target = String(url);
      if (target.includes("status=cancelled")) {
        return Response.json({ items: [], page: 1, pageSize: 20, totalItems: 0 });
      }
      if (target.includes("/audience")) {
        return Response.json({
          items: SAMPLE_AUDIENCE_ITEMS,
          page: 1,
          pageSize: 20,
          totalItems: 2,
        });
      }
      return Response.json(SAMPLE_SHOWTIME);
    });

    renderCheckInRoute({ fetchImpl: fetchMock });
    expect(await screen.findByText("B1")).toBeVisible();

    const statusGroup = screen.getByRole("group", { name: /Trạng thái vé/i });
    fireEvent.click(within(statusGroup).getByRole("button", { name: "Đã hủy" }));
    expect(
      await screen.findByText(/Không tìm thấy vé phù hợp/i),
    ).toBeVisible();

    // Outside check-in window shows proactive warning while still displaying audience list
    const pastShowtimeFetch = vi.fn(async (url) => {
      if (String(url).includes("/audience")) {
        return Response.json({ items: [], page: 1, pageSize: 20, totalItems: 0 });
      }
      return Response.json({
        ...SAMPLE_SHOWTIME,
        status: "started",
      });
    });
    renderCheckInRoute({ fetchImpl: pastShowtimeFetch });
    expect(await screen.findByText(/Ngoài khung giờ soát vé/i)).toBeVisible();

    // Cross-cluster 404 renders safe not-found feedback
    const notFoundFetch = vi.fn(async () =>
      Response.json(
        { code: ERROR_CODES.RESOURCE_NOT_FOUND, message: "Not found", requestId: "req-404" },
        { status: 404 },
      ),
    );
    renderCheckInRoute({ fetchImpl: notFoundFetch });
    expect(await screen.findByText(/Không tìm thấy suất chiếu/i)).toBeVisible();
  });
});
