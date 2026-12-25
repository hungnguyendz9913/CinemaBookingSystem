import { Check, Clock } from "lucide-react";
import { createContext, useContext, useMemo, useState } from "react";
import { Navigate, Outlet, useMatch } from "react-router";
import { ROLES } from "@cinema-booking-system/shared/contracts";
import { useAuthSession } from "../../features/auth/auth-context.jsx";
import { BookingProvider } from "../../features/booking/booking-context.jsx";
import { cn } from "../../lib/cn.js";
import { SystemFeedbackPage } from "../../pages/system-feedback-page.jsx";
import { PublicShell } from "./public-shell.jsx";

const CHECKOUT_STEPS = [
  { number: 1, label: "Chọn ghế", mobileLabel: "Bước 1/4: Chọn ghế", percent: 25 },
  {
    number: 2,
    label: "Bắp nước",
    mobileLabel: "Bước 2/4: Bắp nước (Tùy chọn)",
    percent: 50,
  },
  {
    number: 3,
    label: "Thông tin & Xác nhận",
    mobileLabel: "Bước 3/4: Thông tin & Xác nhận",
    percent: 75,
  },
  { number: 4, label: "Thanh toán", mobileLabel: "Bước 4/4: Thanh toán", percent: 100 },
];

const CheckoutShellMetaContext = createContext(
  /** @type {{ setMeta: (meta: { countdownText?: string | null, caption?: string | null } | null) => void }} */ ({
    setMeta: () => {},
  }),
);

/**
 * Allows active checkout step views to supply mobile progress header metadata
 * (e.g. showtime caption on step 2 or countdown pill on step 3).
 */
// eslint-disable-next-line react-refresh/only-export-components
export function useCheckoutShellMeta() {
  return useContext(CheckoutShellMetaContext);
}

/**
 * Four-step checkout progress header aligned with Figma SCR-BKG-01..03 across
 * Desktop (1280px), Tablet (768px), and Mobile (360px).
 * @param {{ step: number, meta: { countdownText?: string | null, caption?: string | null } | null }} props
 */
function CheckoutStepper({ step, meta }) {
  const current =
    CHECKOUT_STEPS.find((item) => item.number === step) ?? CHECKOUT_STEPS[0];

  return (
    <nav aria-label="Tiến trình đặt vé" className="mb-5">
      {/* Desktop (1280px) & Tablet (768px) horizontal 4-step bar */}
      <ol className="hidden items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--card)] px-4 py-3.5 shadow-xs md:flex lg:px-6">
        {CHECKOUT_STEPS.map((item, index) => {
          const completed = item.number < step;
          const active = item.number === step;
          return (
            <li
              key={item.number}
              aria-current={active ? "step" : undefined}
              className={cn(
                "flex items-center gap-2.5",
                index < CHECKOUT_STEPS.length - 1 && "flex-1",
              )}
            >
              <div className="flex shrink-0 items-center gap-2">
                <span
                  aria-hidden="true"
                  className={cn(
                    "inline-flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold",
                    completed && "bg-[var(--success-bg)] text-[var(--success-fg)]",
                    active && "bg-[var(--primary)] text-[var(--primary-foreground)]",
                    !completed &&
                      !active &&
                      "bg-[var(--muted)] text-[var(--muted-foreground)]",
                  )}
                >
                  {completed ? (
                    <Check className="h-4 w-4" strokeWidth={2.5} />
                  ) : (
                    item.number
                  )}
                </span>
                <span
                  className={cn(
                    "text-sm",
                    completed && "font-semibold text-[var(--success-fg)]",
                    active && "font-semibold text-[var(--primary)]",
                    !completed &&
                      !active &&
                      "font-medium text-[var(--muted-foreground)]",
                  )}
                >
                  {item.label}
                  {active && (
                    <span className="hidden lg:inline"> (Đang thực hiện)</span>
                  )}
                </span>
              </div>
              {index < CHECKOUT_STEPS.length - 1 && (
                <span
                  aria-hidden="true"
                  className={cn(
                    "h-px flex-1",
                    completed ? "bg-green-200" : "bg-[var(--border-subtle)]",
                  )}
                />
              )}
            </li>
          );
        })}
      </ol>

      {/* Mobile (360px) compact progress bar */}
      <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--card)] p-4 shadow-xs md:hidden">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-bold text-[var(--primary)]">
            {current.mobileLabel}
          </span>
          {step === 3 && meta?.countdownText ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--warning-bg)] px-2.5 py-1 text-xs font-bold text-[var(--warning-fg)] tabular-nums">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              {meta.countdownText}
            </span>
          ) : (
            <span className="shrink-0 text-xs font-semibold text-[var(--muted-foreground)] tabular-nums">
              {current.percent}%
            </span>
          )}
        </div>
        <div
          aria-hidden="true"
          className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--secondary)]"
        >
          <div
            className="h-full rounded-full bg-[var(--primary)] transition-all duration-150"
            style={{ width: `${current.percent}%` }}
          />
        </div>
        {meta?.caption && (
          <p className="text-xs leading-5 text-[var(--muted-foreground)] [overflow-wrap:anywhere]">
            {meta.caption}
          </p>
        )}
      </div>
    </nav>
  );
}

/**
 * Dedicated CheckoutShell per system-architecture.md §7.3 & sitemap.md §2.
 * Provides PublicShell chrome, role/session guard, actor-scoped Flux BookingProvider,
 * and the 4-step checkout progress indicator across SCR-BKG-01..03.
 */
export function CheckoutShell() {
  const auth = useAuthSession();
  const isSeats = Boolean(useMatch("/showtimes/:showtimeId/seats"));
  const isConcessions = Boolean(useMatch("/checkout/:bookingId/concessions"));
  const isReview = Boolean(useMatch("/checkout/:bookingId/review"));
  const isPayment = Boolean(useMatch("/checkout/:bookingId/payment"));
  const isResult = Boolean(useMatch("/checkout/:bookingId/result"));
  const isBookingDetail = Boolean(useMatch("/bookings/:bookingId"));
  const checkoutLayout = isPayment || isResult;
  const [meta, setMeta] = useState(null);
  const metaValue = useMemo(() => ({ setMeta }), []);

  const step = isPayment ? 4 : isReview ? 3 : isConcessions ? 2 : isSeats ? 1 : 0;

  let content;
  if (auth.isChecking) {
    content = <p role="status">Đang kiểm tra phiên đăng nhập…</p>;
  } else if (auth.status === "error") {
    content = <SystemFeedbackPage mode="session_rejected" />;
  } else if (auth.user && auth.user.role !== ROLES.CUSTOMER) {
    return <Navigate to="/forbidden" replace />;
  } else {
    content = (
      <div
        className={cn(
          "mx-auto w-full",
          checkoutLayout ? "max-w-[1136px]" : "max-w-6xl",
        )}
      >
        {/* Booking detail tracks the visit's original actor to deny access after an account change. */}
        <BookingProvider key={isBookingDetail ? "booking-detail" : (auth.user?.id ?? "guest")}>
          <CheckoutShellMetaContext.Provider value={metaValue}>
            {step > 0 && <CheckoutStepper step={step} meta={meta} />}
            <Outlet />
          </CheckoutShellMetaContext.Provider>
        </BookingProvider>
      </div>
    );
  }

  return <PublicShell checkoutLayout={checkoutLayout}>{content}</PublicShell>;
}
