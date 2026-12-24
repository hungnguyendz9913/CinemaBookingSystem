import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import {
  ElectronicTicketSection,
  TicketDeliveryStatus,
  TicketQrCode,
} from "../../src/features/tickets/index.js";

const SAMPLE_BOOKING = {
  id: "11111111-1111-4111-8111-111111111111",
  bookingCode: "BK-8K4M2P9X",
  status: "confirmed",
  movieTitle: "Dòng Sông Đêm",
  cinemaName: "Riverside Cinema",
  roomName: "Phòng 1",
  scheduledStart: "2026-12-25T12:30:00.000Z", // 25/12/2026 19:30 ICT
  contactEmail: "an@example.test",
};

const SAMPLE_TICKETS = [
  {
    ticketId: "22222222-2222-4222-8222-222222222222",
    seatType: "regular",
    seatLabels: ["A5"],
    qrPayload: "tkt_single_valid_token_001",
    status: "valid",
    checkedInAt: null,
  },
  {
    ticketId: "33333333-3333-4333-8333-333333333333",
    seatType: "couple",
    seatLabels: ["J1", "J2"],
    qrPayload: "tkt_couple_valid_token_002",
    status: "valid",
    checkedInAt: null,
  },
];

describe("Reusable electronic ticket presentation components (T-043-04)", () => {
  it("TicketQrCode renders a high-contrast SVG QR code with quiet zone, aria-label, and human-readable reference", () => {
    render(
      <TicketQrCode
        qrPayload="tkt_opaque_test_token_01"
        ticketId="22222222-2222-4222-8222-222222222222"
        seatLabels={["A5"]}
      />,
    );

    const qrImg = screen.getByRole("img", { name: /mã qr vé ghế a5/i });
    expect(qrImg.tagName.toLowerCase()).toBe("svg");
    expect(qrImg.querySelector("path, rect")).not.toBeNull();
    // White quiet zone wrapper
    expect(qrImg.parentElement?.className).toContain("bg-white");
    expect(
      screen.getByText("22222222-2222-4222-8222-222222222222"),
    ).toBeVisible();
  });

  it("TicketQrCode suppresses any QR graphic when invalidated (cancelled or unauthorized)", () => {
    render(
      <TicketQrCode
        qrPayload="tkt_should_not_render"
        ticketId="22222222-2222-4222-8222-222222222222"
        seatLabels={["A5"]}
        invalidated
        invalidatedReason="Vé đã bị hủy — không còn hiệu lực soát vé"
      />,
    );

    expect(screen.queryByRole("img", { name: /mã qr/i })).toBeNull();
    expect(screen.getByText(/vé đã bị hủy/i)).toBeVisible();
  });

  it.each([
    ["not_queued", "Chưa xếp hàng gửi"],
    ["queued", "Đã xếp hàng gửi tới an@example.test"],
    ["submitted", "Máy chủ email đã tiếp nhận"],
    ["failed", "Gửi email thất bại"],
    ["unknown", "Chưa xác minh được"],
  ])(
    "TicketDeliveryStatus displays exact issued count and Vietnamese %s email status",
    (emailStatus, expectedLabel) => {
      render(
        <TicketDeliveryStatus
          confirmed
          tickets={{ available: true, count: 2, emailStatus }}
          recipientEmail="an@example.test"
          hasDetailLink={false}
        />,
      );

      expect(screen.getByText("Đã phát hành")).toBeVisible();
      expect(screen.getByText(/2 vé điện tử/i)).toBeVisible();
      expect(screen.getByText(expectedLabel)).toBeVisible();
    },
  );

  it("TicketDeliveryStatus renders independent BOOKING-05 email-failure reassurance with zero unapproved resend or export actions", () => {
    render(
      <TicketDeliveryStatus
        confirmed
        tickets={{ available: true, count: 2, emailStatus: "failed" }}
        recipientEmail="an@example.test"
        hasDetailLink
      />,
    );

    expect(screen.getByText("Gửi email thất bại")).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent(
      /vé điện tử.*vẫn hợp lệ/i,
    );
    expect(
      screen.queryByRole("button", { name: /gửi lại|resend|tải xuống|xuất|pdf/i }),
    ).toBeNull();
  });

  it("ElectronicTicketSection renders accessible loading skeleton with zero QR codes", () => {
    const { container } = render(
      <MemoryRouter>
        <ElectronicTicketSection status="loading" />
      </MemoryRouter>,
    );

    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.queryByRole("img", { name: /mã qr/i })).toBeNull();
  });

  it("ElectronicTicketSection renders empty state when zero issued tickets exist", () => {
    render(
      <MemoryRouter>
        <ElectronicTicketSection
          status="ready"
          booking={SAMPLE_BOOKING}
          tickets={[]}
          emailStatus="not_queued"
        />
      </MemoryRouter>,
    );

    expect(screen.getByText(/chưa có vé điện tử/i)).toBeVisible();
    expect(screen.queryByRole("img", { name: /mã qr/i })).toBeNull();
  });

  it("ElectronicTicketSection renders error alert with >= 44px touch target retry action", async () => {
    const onRetry = vi.fn();
    render(
      <MemoryRouter>
        <ElectronicTicketSection
          status="error"
          errorMessage="Không thể tải danh sách vé điện tử."
          onRetry={onRetry}
        />
      </MemoryRouter>,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      /không thể tải danh sách vé điện tử/i,
    );
    const retryBtn = screen.getByRole("button", { name: /thử lại/i });
    expect(retryBtn.className).toMatch(/min-h-11|min-h-\[44px\]|h-11/);
    await userEvent.click(retryBtn);
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("ElectronicTicketSection suppresses all QR codes in unauthorized (BOOKING-13) state and links to /booking-lookup", () => {
    render(
      <MemoryRouter>
        <ElectronicTicketSection
          status="unauthorized"
          booking={SAMPLE_BOOKING}
          tickets={SAMPLE_TICKETS}
          lookupHref="/booking-lookup"
        />
      </MemoryRouter>,
    );

    expect(screen.queryByRole("img", { name: /mã qr/i })).toBeNull();
    expect(screen.queryByText("tkt_single_valid_token_001")).toBeNull();
    const lookupLink = screen.getByRole("link", { name: /tra cứu vé/i });
    expect(lookupLink).toHaveAttribute("href", "/booking-lookup");
  });

  it("ElectronicTicketSection renders valid single and Couple 1-QR cards with localized showtime, BOOKING-05 banner, and responsive grid", () => {
    const { container } = render(
      <MemoryRouter>
        <ElectronicTicketSection
          status="ready"
          booking={SAMPLE_BOOKING}
          tickets={SAMPLE_TICKETS}
          emailStatus="failed"
        />
      </MemoryRouter>,
    );

    // 2 cards -> 2 SVG QR codes (1 for A5, 1 for Couple pair J1, J2)
    const qrCodes = screen.getAllByRole("img", { name: /mã qr/i });
    expect(qrCodes).toHaveLength(2);
    expect(screen.getByText(/ghế đôi • 1 mã qr cho cả cặp ghế/i)).toBeVisible();
    expect(screen.getByText("J1, J2")).toBeVisible();
    expect(screen.getByText("A5")).toBeVisible();
    // Localized Asia/Ho_Chi_Minh date/time
    expect(screen.getAllByText(/25\/12\/2026/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/19:30/).length).toBeGreaterThanOrEqual(1);
    // Independent BOOKING-05 reassurance keeps valid tickets visible
    expect(screen.getByRole("alert")).toHaveTextContent(
      /vé điện tử.*vẫn hợp lệ/i,
    );
    // Responsive 1-col -> 2-col grid
    expect(container.querySelector(".grid.grid-cols-1.md\\:grid-cols-2")).not.toBeNull();
    // Zero unapproved resend or export actions
    expect(
      screen.queryByRole("button", { name: /gửi lại|resend|tải xuống|xuất|pdf/i }),
    ).toBeNull();
  });

  it("ElectronicTicketSection marks checked_in tickets and suppresses QR on cancelled (BOOKING-08) tickets", () => {
    render(
      <MemoryRouter>
        <ElectronicTicketSection
          status="ready"
          booking={SAMPLE_BOOKING}
          tickets={[
            {
              ticketId: "44444444-4444-4444-8444-444444444444",
              seatType: "vip",
              seatLabels: ["B2"],
              qrPayload: "tkt_checked_in_01",
              status: "checked_in",
              checkedInAt: "2026-12-25T12:15:00.000Z",
            },
            {
              ticketId: "55555555-5555-4555-8555-555555555555",
              seatType: "regular",
              seatLabels: ["A9"],
              qrPayload: "tkt_cancelled_02",
              status: "cancelled",
              checkedInAt: null,
            },
          ]}
          emailStatus="submitted"
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("Đã soát vé")).toBeVisible();
    expect(screen.getByText(/đã soát vé vào rạp lúc 25\/12\/2026 19:15/i)).toBeVisible();
    expect(screen.getByText("Đã hủy")).toBeVisible();
    // Cancelled ticket MUST NOT expose a usable QR image
    expect(screen.queryByRole("img", { name: /ghế a9/i })).toBeNull();
  });
});
