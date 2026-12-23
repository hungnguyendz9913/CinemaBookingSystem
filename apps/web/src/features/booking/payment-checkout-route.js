import { redirect } from "react-router";
import { checkoutLoader, resolveCheckoutRequester } from "./checkout-route.js";
import { getRouterBridge } from "../auth/router-bridge.js";

/** @param {Parameters<typeof checkoutLoader>[0]} args */
export async function loadPaymentCheckout(args) {
  const loaded = await checkoutLoader({ ...args, cancelOnNavigation: true });
  if (loaded instanceof Response) return loaded;
  if (loaded.kind === "forbidden") return redirect("/forbidden");
  if (loaded.kind === "stale_actor") return redirect("/booking-lookup");
  if (loaded.kind !== "ok") return loaded;

  const booking = loaded.data.value;
  const base = "/checkout/" + encodeURIComponent(loaded.bookingId);
  if (
    booking.status === "pending" &&
    !booking.checkoutLocked &&
    booking.reviewStatus !== "ineligible"
  ) {
    return redirect(base + "/review");
  }
  const onPayment = new URL(args.request.url).pathname.endsWith("/payment");
  if (
    onPayment &&
    (!booking.checkoutLocked ||
      booking.status !== "pending" ||
      (booking.latestAttempt && !booking.canStartNewAttempt))
  ) {
    return redirect(base + "/result");
  }
  if (onPayment || !booking.latestAttempt) return loaded;

  const { signal } = args.request;
  const bridge = await getRouterBridge(signal);
  const auth = bridge.getAuth();
  if (
    auth.status === "error" ||
    (auth.user?.id ?? "guest") !== loaded.actorKey
  ) {
    return redirect("/booking-lookup");
  }
  const path = "/bookings/" + encodeURIComponent(loaded.bookingId);
  const attemptId = booking.latestAttempt.id;
  try {
    const attempt = await resolveCheckoutRequester(auth)(
      path + "/payment-attempts/" + encodeURIComponent(attemptId),
      { signal },
    );
    signal.throwIfAborted();
    const refreshed = await checkoutLoader({
      ...args,
      cancelOnNavigation: true,
    });
    if (refreshed instanceof Response || refreshed.kind !== "ok")
      return refreshed;
    if (refreshed.actorKey !== loaded.actorKey)
      return redirect("/booking-lookup");
    if (
      refreshed.data.value.latestAttempt?.id !== attemptId ||
      attempt?.id !== attemptId
    ) {
      return { ...refreshed, checkIncomplete: true };
    }
    const latest = refreshed.data.value.latestAttempt;
    return {
      ...refreshed,
      attempt: { ...attempt, ...latest },
    };
  } catch (error) {
    signal.throwIfAborted();
    const { status, retryAfterSeconds } = /** @type {any} */ (error) ?? {};
    if (
      (bridge.getAuth().user?.id ?? "guest") !== loaded.actorKey ||
      status === 401 ||
      status === 404
    ) {
      bridge.queryClient.removeQueries({
        queryKey: ["checkout", loaded.actorKey, loaded.bookingId],
      });
      return redirect("/booking-lookup");
    }
    if (status === 403) return redirect("/forbidden");
    return { ...loaded, checkIncomplete: true, retryAfterSeconds };
  }
}
