import { createBrowserRouter } from "react-router";
import { ROLES } from "@cinema-booking-system/shared/contracts";
import { PublicShell } from "../components/shells/public-shell.jsx";
import { HomePage } from "../pages/home-page.jsx";
import {
  ForbiddenRoute,
  OperationalErrorBoundary,
  PublicErrorBoundary,
  SystemFeedbackPage,
} from "../pages/system-feedback-page.jsx";
import { WorkspacePlaceholderPage } from "../pages/workspace-placeholder-page.jsx";
import {
  GuestOnlyRoute,
  RequireAuth,
  RouteLoadingFallback,
} from "./guards.jsx";

/**
 * Create React Router v8 Data Router route tree with lazy route chunk splitting
 * per system-architecture.md §7.3 & sitemap.md §4.
 * Register SCR-BKG-07 through bookingDetailRoute when its authorized loader and view are available.
 * @param {{ extraRoutes?: import("react-router").RouteObject[], bookingDetailRoute?: import("react-router").NonIndexRouteObject }} [options]
 * @returns {import("react-router").RouteObject[]}
 */
export function createAppRoutes({ extraRoutes = [], bookingDetailRoute = {
  lazy: async () => ({
    Component: (await import("../features/booking-lookup/booking-detail.jsx")).BookingDetailRoute,
  }),
} } = {}) {
  return [
    {
      path: "/",
      Component: PublicShell,
      ErrorBoundary: PublicErrorBoundary,
      HydrateFallback: RouteLoadingFallback,
      children: [
        { index: true, Component: HomePage },
        {
          path: "movies/:movieId",
          lazy: async () => {
            const mod = await import("../pages/movie-detail-page.jsx");
            return { Component: mod.MovieDetailPage };
          },
        },
        {
          path: "booking-lookup",
          lazy: async () => ({
            Component: (await import("../features/booking-lookup/booking-lookup.jsx")).BookingLookupRoute,
          }),
        },
        {
          path: "sign-in",
          element: <GuestOnlyRoute />,
          children: [
            {
              index: true,
              lazy: async () => {
                const mod = await import("../pages/sign-in-page.jsx");
                return { Component: mod.SignInPage };
              },
            },
          ],
        },
        {
          path: "register",
          element: <GuestOnlyRoute />,
          children: [
            {
              index: true,
              lazy: async () => {
                const mod = await import("../pages/register-page.jsx");
                return { Component: mod.RegisterPage };
              },
            },
          ],
        },
        {
          path: "account/confirm-email",
          lazy: async () => {
            const mod = await import("./chunks/account-routes.jsx");
            return { Component: mod.AccountConfirmEmailRoute };
          },
        },
        {
          path: "verify-email",
          lazy: async () => {
            const mod = await import("../pages/verify-email-page.jsx");
            return { Component: mod.VerifyEmailPage };
          },
        },
        {
          path: "forgot-password",
          element: <GuestOnlyRoute />,
          children: [
            {
              index: true,
              lazy: async () => {
                const mod = await import("../pages/forgot-password-page.jsx");
                return { Component: mod.ForgotPasswordPage };
              },
            },
          ],
        },
        {
          path: "reset-password",
          lazy: async () => {
            const mod = await import("../pages/reset-password-page.jsx");
            return { Component: mod.ResetPasswordPage };
          },
        },
        {
          path: "auth/google/callback",
          lazy: async () => {
            const mod = await import("../pages/google-callback-page.jsx");
            return { Component: mod.GoogleCallbackPage };
          },
        },
        {
          path: "account",
          element: <RequireAuth allowedRoles={[ROLES.CUSTOMER]} />,
          children: [
            {
              path: "profile",
              lazy: async () => {
                const mod = await import("./chunks/account-routes.jsx");
                return { Component: mod.AccountProfileRoute };
              },
            },
            {
              path: "bookings",
              lazy: async () => {
                const { AccountBookingsRoute } = await import(
                  "./chunks/account-routes.jsx"
                );
                return {
                  Component: function AccountBookingsScreen() {
                    return (
                      <AccountBookingsRoute
                        hasBookingDetailRoute={Boolean(bookingDetailRoute)}
                      />
                    );
                  },
                };
              },
            },
          ],
        },
        ...extraRoutes,
        {
          path: "*",
          element: <SystemFeedbackPage mode="not_found" />,
        },
      ],
    },
    {
      lazy: async () => ({
        Component: (await import("../components/shells/checkout-shell.jsx"))
          .CheckoutShell,
      }),
      ErrorBoundary: PublicErrorBoundary,
      HydrateFallback: RouteLoadingFallback,
      children: [
        {
          path: "/showtimes/:showtimeId/seats",
          lazy: async () => {
            const { SeatSelectionRoute } = await import(
              "../features/booking/seat-selection.jsx"
            );
            return { Component: SeatSelectionRoute };
          },
        },
        ...["concessions", "review"].map((step) => ({
          path: "/checkout/:bookingId/" + step,
          lazy: async () => {
            const [{ CheckoutRoute }, routeHandlers] = await Promise.all([
              import("../features/booking/checkout.jsx"),
              import("../features/booking/checkout-route.js"),
            ]);
            return {
              Component: CheckoutRoute,
              loader: routeHandlers.checkoutLoader,
              action: routeHandlers.checkoutAction,
              shouldRevalidate: routeHandlers.checkoutShouldRevalidate,
            };
          },
        })),
        ...["payment", "result"].map((step) => ({
          path: "/checkout/:bookingId/" + step,
          lazy: async () => {
            const [{ PaymentCheckout }, route] = await Promise.all([
              import("../features/booking/payment-checkout.jsx"),
              import("../features/booking/payment-checkout-route.js"),
            ]);
            return {
              Component: function CheckoutPaymentScreen() {
                return (
                  <PaymentCheckout
                    hasBookingDetailRoute={Boolean(bookingDetailRoute)}
                  />
                );
              },
              loader: route.loadPaymentCheckout,
            };
          },
        })),
        ...(bookingDetailRoute
          ? [{ ...bookingDetailRoute, path: "/bookings/:bookingId" }]
          : []),
      ],
    },
    {
      path: "/operations",
      lazy: async () => {
        const { OpsAdminShell } =
          await import("../components/shells/ops-admin-shell.jsx");
        return {
          Component: function OperationsLayout() {
            return (
              <RequireAuth
                allowedRoles={[ROLES.STAFF, ROLES.MANAGER, ROLES.ADMIN]}
              >
                <OpsAdminShell />
              </RequireAuth>
            );
          },
        };
      },
      ErrorBoundary: OperationalErrorBoundary,
      HydrateFallback: RouteLoadingFallback,
      children: [
        {
          path: "showtimes",
          lazy: async () => {
            const { ShowtimeList } =
              await import("../features/showtimes/list.jsx");
            return { Component: ShowtimeList };
          },
        },
        {
          path: "showtimes/:showtimeId",
          lazy: async () => {
            const { ShowtimeDetail } =
              await import("../features/showtimes/detail.jsx");
            return { Component: ShowtimeDetail };
          },
        },
        ...["showtimes/new", "showtimes/:showtimeId/edit"].map((path) => ({
          path,
          element: <RequireAuth allowedRoles={[ROLES.MANAGER, ROLES.ADMIN]} />,
          children: [
            {
              index: true,
              lazy: async () => {
                const { ShowtimeEditor } =
                  await import("../features/showtimes/editor.jsx");
                return { Component: ShowtimeEditor };
              },
            },
          ],
        })),
        {
          path: "showtimes/:showtimeId/check-in",
          element: <RequireAuth allowedRoles={[ROLES.STAFF, ROLES.MANAGER]} />,
          children: [
            {
              index: true,
              lazy: async () => {
                const mod = await import("./chunks/ops-routes.jsx");
                return { Component: mod.OpsCheckInRoute };
              },
            },
          ],
        },
        {
          path: "bookings",
          element: <RequireAuth allowedRoles={[ROLES.MANAGER, ROLES.ADMIN]} />,
          children: [{
            lazy: async () => {
              const { OperationalBookingsLayout } = await import("../features/operational-bookings/layout.jsx");
              return { Component: OperationalBookingsLayout };
            },
            children: [
              {
                index: true,
                lazy: async () => {
                  const { OperationalBookingsList } = await import("../features/operational-bookings/list.jsx");
                  return { Component: OperationalBookingsList };
                },
              },
              {
                path: ":bookingId",
                lazy: async () => {
                  const { OperationalBookingDetail } = await import("../features/operational-bookings/detail.jsx");
                  return { Component: OperationalBookingDetail };
                },
              },
            ],
          }],
        },
        {
          path: "reports",
          element: <RequireAuth allowedRoles={[ROLES.MANAGER, ROLES.ADMIN]} />,
          children: [
            {
              index: true,
              lazy: async () => {
                const { BusinessReportsPage } = await import(
                  "../features/reports/reports-page.jsx"
                );
                return { Component: BusinessReportsPage };
              },
            },
          ],
        },
        {
          path: "*",
          element: <SystemFeedbackPage mode="not_found" />,
        },
      ],
    },
    {
      path: "/admin",
      lazy: async () => {
        const { OpsAdminShell } =
          await import("../components/shells/ops-admin-shell.jsx");
        return {
          Component: function AdminLayout() {
            return (
              <RequireAuth allowedRoles={[ROLES.ADMIN]}>
                <OpsAdminShell />
              </RequireAuth>
            );
          },
        };
      },
      ErrorBoundary: OperationalErrorBoundary,
      HydrateFallback: RouteLoadingFallback,
      children: [
        {
          path: "rooms/:roomId/seat-map",
          lazy: async () => ({
            Component: (await import("../features/seat-map/route.jsx"))
              .SeatMapRoute,
          }),
        },
        ...[
          "cinemas",
          "cinemas/new",
          "cinemas/:cinemaId/edit",
          "cinemas/:cinemaId/rooms",
          "cinemas/:cinemaId/rooms/new",
          "cinemas/:cinemaId/rooms/:roomId/edit",
        ].map((path) => ({
          path,
          lazy: async () => {
            const { VenueRoute } =
              await import("../features/venues/venue-route.jsx");
            return { Component: VenueRoute };
          },
        })),
        {
          path: "genres",
          lazy: async () => {
            const mod = await import("./chunks/admin-routes.jsx");
            return { Component: mod.AdminGenresRoute };
          },
        },
        {
          path: "movies",
          lazy: async () => {
            const mod = await import("./chunks/admin-routes.jsx");
            return { Component: mod.AdminMoviesRoute };
          },
        },
        {
          path: "movies/new",
          lazy: async () => {
            const mod = await import("./chunks/admin-routes.jsx");
            return { Component: mod.AdminMovieNewRoute };
          },
        },
        {
          path: "movies/:movieId/edit",
          lazy: async () => {
            const mod = await import("./chunks/admin-routes.jsx");
            return { Component: mod.AdminMovieEditRoute };
          },
        },
        {
          path: "prices",
          lazy: async () => {
            const mod = await import("../pages/admin-price-tables-page.jsx");
            return { Component: mod.AdminPriceTablesPage };
          },
        },
        {
          path: "prices/new",
          lazy: async () => {
            const mod = await import("../pages/admin-price-table-editor-page.jsx");
            return { Component: mod.AdminPriceTableEditorPage };
          },
        },
        {
          path: "prices/:priceTableId/edit",
          lazy: async () => {
            const mod = await import("../pages/admin-price-table-editor-page.jsx");
            return { Component: mod.AdminPriceTableEditorPage };
          },
        },
        {
          path: "combos",
          lazy: async () => {
            const mod = await import("../pages/admin-combos-page.jsx");
            return { Component: mod.AdminCombosPage };
          },
        },
        {
          path: "combos/new",
          lazy: async () => {
            const mod = await import("../pages/admin-combo-editor-page.jsx");
            return { Component: mod.AdminComboEditorPage };
          },
        },
        {
          path: "combos/:comboId/edit",
          lazy: async () => {
            const mod = await import("../pages/admin-combo-editor-page.jsx");
            return { Component: mod.AdminComboEditorPage };
          },
        },
        {
          path: "users/new",
          lazy: async () => {
            const mod = await import("../pages/admin/user-editor-page.jsx");
            return { Component: mod.AdminUserEditorPage };
          },
        },
        {
          path: "users/:userId",
          lazy: async () => {
            const mod = await import("../pages/admin/user-editor-page.jsx");
            return { Component: mod.AdminUserEditorPage };
          },
        },
        {
          path: "users",
          lazy: async () => {
            const mod = await import("./chunks/admin-routes.jsx");
            return { Component: mod.AdminUsersRoute };
          },
        },
        {
          path: "*",
          element: <SystemFeedbackPage mode="not_found" />,
        },
      ],
    },
    {
      path: "/forbidden",
      Component: ForbiddenRoute,
      ErrorBoundary: PublicErrorBoundary,
    },
  ];
}

/** @param {Parameters<typeof createAppRoutes>[0]} [options] */
export function createWebRouter(options) {
  return createBrowserRouter(createAppRoutes(options));
}
