import { describe, expect, it, vi } from "vitest";
import { ROLES } from "@cinema-booking-system/shared/contracts";
import {
  AUTH_ACTIONS,
  authReducer,
  hasAuthIdentityChanged,
  initialAuthState,
} from "../../src/features/auth/auth-reducer.js";
import { createRefreshCoordinator } from "../../src/features/auth/refresh-coordinator.js";
import {
  extractVerificationTokenFromHash,
  getDefaultHomeForRole,
  isPathAllowedForRole,
  resolvePostLoginDestination,
  sanitizeReturnTo,
} from "../../src/features/auth/redirect.js";

describe("authReducer (RAM-only session state)", () => {
  it("transitions idle -> checking -> authenticated with computed expiresAt", () => {
    const checking = authReducer(initialAuthState, {
      type: AUTH_ACTIONS.CHECK_START,
    });
    expect(checking.status).toBe("checking");

    const authed = authReducer(checking, {
      type: AUTH_ACTIONS.AUTHENTICATED,
      payload: {
        accessToken: "jwt-1",
        expiresInSeconds: 900,
        user: {
          id: "aaaa1111-1111-4111-8111-111111111111",
          email: "customer@cinema.local",
          fullName: "Nguyễn Khách Hàng",
          role: ROLES.CUSTOMER,
          cinemaClusterId: null,
        },
        now: 1_000_000,
      },
    });
    expect(authed.status).toBe("authenticated");
    expect(authed.accessToken).toBe("jwt-1");
    expect(authed.expiresAt).toBe(1_900_000);
    expect(authed.user?.role).toBe(ROLES.CUSTOMER);
    expect(authed.refreshBlocked).toBe(false);
  });

  it("wipes accessToken and user on unauthenticated, logout, and origin_forbidden", () => {
    const signedIn = authReducer(initialAuthState, {
      type: AUTH_ACTIONS.AUTHENTICATED,
      payload: {
        accessToken: "jwt-secret-in-ram",
        expiresInSeconds: 900,
        user: {
          id: "aaaa1111-1111-4111-8111-111111111111",
          email: "customer@cinema.local",
          fullName: "Nguyễn Khách Hàng",
          role: ROLES.CUSTOMER,
          cinemaClusterId: null,
        },
        now: 1000,
      },
    });

    const revoked = authReducer(signedIn, {
      type: AUTH_ACTIONS.UNAUTHENTICATED,
      payload: { reason: "session_revoked" },
    });
    expect(revoked.status).toBe("unauthenticated");
    expect(revoked.accessToken).toBeNull();
    expect(revoked.user).toBeNull();
    expect(revoked.lastReason).toBe("session_revoked");

    const originBlocked = authReducer(signedIn, {
      type: AUTH_ACTIONS.ORIGIN_FORBIDDEN,
    });
    expect(originBlocked.status).toBe("error");
    expect(originBlocked.accessToken).toBeNull();
    expect(originBlocked.refreshBlocked).toBe(true);
    expect(originBlocked.lastReason).toBe("origin_forbidden");

    // Once refreshBlocked is set, CHECK_START MUST NOT re-enter checking loop
    const afterRetry = authReducer(originBlocked, {
      type: AUTH_ACTIONS.CHECK_START,
    });
    expect(afterRetry.status).toBe("error");
    expect(afterRetry.refreshBlocked).toBe(true);
  });

  it("clears state cleanly on explicit logout and resets refreshBlocked", () => {
    const blocked = authReducer(initialAuthState, {
      type: AUTH_ACTIONS.ORIGIN_FORBIDDEN,
    });
    const loggedOut = authReducer(blocked, { type: AUTH_ACTIONS.LOGGED_OUT });
    expect(loggedOut.status).toBe("unauthenticated");
    expect(loggedOut.accessToken).toBeNull();
    expect(loggedOut.lastReason).toBe("logout");
    expect(loggedOut.refreshBlocked).toBe(false);
  });

  it("detects identity or scope changes across user id, role, and cinemaClusterId", () => {
    const staffQ1 = {
      id: "aaaa2222-2222-4222-8222-222222222222",
      email: "staff.q1@cinema.local",
      fullName: "Trần Nhân Viên Q1",
      role: ROLES.STAFF,
      cinemaClusterId: "11111111-1111-4111-8111-111111111111",
    };

    expect(hasAuthIdentityChanged(null, staffQ1)).toBe(false);
    expect(hasAuthIdentityChanged(staffQ1, { ...staffQ1 })).toBe(false);
    expect(
      hasAuthIdentityChanged(staffQ1, {
        ...staffQ1,
        id: "aaaa9999-9999-4999-8999-999999999999",
      }),
    ).toBe(true);
    expect(
      hasAuthIdentityChanged(staffQ1, { ...staffQ1, role: ROLES.MANAGER }),
    ).toBe(true);
    expect(
      hasAuthIdentityChanged(staffQ1, {
        ...staffQ1,
        cinemaClusterId: "22222222-2222-4222-8222-222222222222",
      }),
    ).toBe(true);
    expect(
      hasAuthIdentityChanged(staffQ1, { ...staffQ1, cinemaClusterId: null }),
    ).toBe(true);
    expect(hasAuthIdentityChanged(staffQ1, null)).toBe(true);
  });
});

describe("createRefreshCoordinator (single-flight + Web Locks + BroadcastChannel)", () => {
  it("deduplicates concurrent in-tab refreshes into a single network call and writes nothing to Web Storage", async () => {
    const localSetSpy = vi.spyOn(Storage.prototype, "setItem");
    /** @type {(value: any) => void} */
    let resolveFetch = () => {};
    const refreshFn = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const coordinator = createRefreshCoordinator({ locks: null, BroadcastChannelImpl: null });
    const p1 = coordinator.refreshOnce({ staleAccessToken: "old-jwt", refreshFn });
    const p2 = coordinator.refreshOnce({ staleAccessToken: "old-jwt", refreshFn });
    const p3 = coordinator.refreshOnce({ staleAccessToken: "old-jwt", refreshFn });

    expect(refreshFn).toHaveBeenCalledTimes(1);

    const renewed = {
      accessToken: "new-jwt",
      expiresInSeconds: 900,
      user: {
        id: "aaaa1111-1111-4111-8111-111111111111",
        email: "customer@cinema.local",
        fullName: "Nguyễn Khách Hàng",
        role: ROLES.CUSTOMER,
        cinemaClusterId: null,
      },
    };
    resolveFetch(renewed);

    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    expect(r1).toEqual(renewed);
    expect(r2).toEqual(renewed);
    expect(r3).toEqual(renewed);
    expect(localSetSpy).not.toHaveBeenCalled();
    localSetSpy.mockRestore();
  });

  it("serializes cross-tab refreshes via Web Locks and BroadcastChannel so waiting tab reuses renewed token without calling /refresh twice", async () => {
    /** @type {Set<(event: { data: any }) => void>} */
    const bus = new Set();
    class FakeBroadcastChannel {
      constructor() {
        /** @type {((event: { data: any }) => void) | null} */
        this.onmessage = null;
        this._handler = (event) => {
          if (this.onmessage) this.onmessage(event);
        };
        bus.add(this._handler);
      }
      postMessage(data) {
        for (const handler of bus) {
          if (handler !== this._handler) {
            handler({ data });
          }
        }
      }
      close() {
        bus.delete(this._handler);
      }
    }

    // Serial mutex mimicking navigator.locks.request
    let lockChain = Promise.resolve();
    const fakeLocks = {
      request(_name, callback) {
        const run = lockChain.then(() => callback({ name: _name }));
        lockChain = run.catch(() => {});
        return run;
      },
    };

    const tab1 = createRefreshCoordinator({
      locks: fakeLocks,
      BroadcastChannelImpl: FakeBroadcastChannel,
    });
    const tab2 = createRefreshCoordinator({
      locks: fakeLocks,
      BroadcastChannelImpl: FakeBroadcastChannel,
    });

    const tab1Refresh = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 15));
      return {
        accessToken: "tab1-renewed-jwt",
        expiresInSeconds: 900,
        user: {
          id: "aaaa1111-1111-4111-8111-111111111111",
          email: "customer@cinema.local",
          fullName: "Nguyễn Khách Hàng",
          role: ROLES.CUSTOMER,
          cinemaClusterId: null,
        },
      };
    });
    const tab2Refresh = vi.fn(async () => {
      throw new Error("tab2 must NOT call /refresh after tab1 broadcast");
    });

    const [res1, res2] = await Promise.all([
      tab1.refreshOnce({ staleAccessToken: "expired-jwt", refreshFn: tab1Refresh }),
      tab2.refreshOnce({ staleAccessToken: "expired-jwt", refreshFn: tab2Refresh }),
    ]);

    expect(tab1Refresh).toHaveBeenCalledTimes(1);
    expect(tab2Refresh).toHaveBeenCalledTimes(0);
    expect(res1.accessToken).toBe("tab1-renewed-jwt");
    expect(res2.accessToken).toBe("tab1-renewed-jwt");

    tab1.dispose();
    tab2.dispose();
  });

  it("notifies sibling tabs on broadcastLogout", () => {
    /** @type {Set<(event: { data: any }) => void>} */
    const bus = new Set();
    class FakeBroadcastChannel {
      constructor() {
        this.onmessage = null;
        this._handler = (event) => {
          if (this.onmessage) this.onmessage(event);
        };
        bus.add(this._handler);
      }
      postMessage(data) {
        for (const handler of bus) {
          if (handler !== this._handler) handler({ data });
        }
      }
      close() {
        bus.delete(this._handler);
      }
    }

    const onCleared = vi.fn();
    const tab1 = createRefreshCoordinator({
      locks: null,
      BroadcastChannelImpl: FakeBroadcastChannel,
    });
    const tab2 = createRefreshCoordinator({
      locks: null,
      BroadcastChannelImpl: FakeBroadcastChannel,
      onExternalCleared: onCleared,
    });

    tab1.broadcastCleared("logout");
    expect(onCleared).toHaveBeenCalledWith("logout");

    tab1.dispose();
    tab2.dispose();
  });

  it("broadcasts explicit login sessions to sibling tabs without using Web Storage", () => {
    const localSetSpy = vi.spyOn(Storage.prototype, "setItem");
    /** @type {Set<(event: { data: any }) => void>} */
    const bus = new Set();
    class FakeBroadcastChannel {
      constructor() {
        this.onmessage = null;
        this._handler = (event) => {
          if (this.onmessage) this.onmessage(event);
        };
        bus.add(this._handler);
      }
      postMessage(data) {
        for (const handler of bus) {
          if (handler !== this._handler) handler({ data });
        }
      }
      close() {
        bus.delete(this._handler);
      }
    }

    const onExternalSession = vi.fn();
    const tab1 = createRefreshCoordinator({
      locks: null,
      BroadcastChannelImpl: FakeBroadcastChannel,
    });
    const tab2 = createRefreshCoordinator({
      locks: null,
      BroadcastChannelImpl: FakeBroadcastChannel,
      onExternalSession,
    });

    const nextSession = {
      accessToken: "jwt-user-2",
      expiresInSeconds: 900,
      user: {
        id: "aaaa3333-3333-4333-8333-333333333333",
        email: "manager.q1@cinema.local",
        fullName: "Lê Quản Lý Q1",
        role: ROLES.MANAGER,
        cinemaClusterId: "11111111-1111-4111-8111-111111111111",
      },
    };
    tab1.broadcastSession(nextSession);

    expect(onExternalSession).toHaveBeenCalledWith(nextSession);
    expect(localSetSpy).not.toHaveBeenCalled();
    localSetSpy.mockRestore();
    tab1.dispose();
    tab2.dispose();
  });
});

describe("open-redirect validator, role permissions & verification fragment parser", () => {
  it("sanitizes safe internal paths and rejects external/protocol/loop URLs", () => {
    expect(sanitizeReturnTo("/account/bookings?page=2")).toBe(
      "/account/bookings?page=2",
    );
    expect(sanitizeReturnTo("/operations/showtimes")).toBe(
      "/operations/showtimes",
    );

    expect(sanitizeReturnTo("https://evil.example/phish")).toBeNull();
    expect(sanitizeReturnTo("http://evil.example")).toBeNull();
    expect(sanitizeReturnTo("//evil.example/path")).toBeNull();
    expect(sanitizeReturnTo("/\\evil.example")).toBeNull();
    expect(sanitizeReturnTo("javascript:alert(1)")).toBeNull();
    expect(sanitizeReturnTo("/sign-in")).toBeNull();
    expect(sanitizeReturnTo("/sign-in?returnTo=/")).toBeNull();
    expect(sanitizeReturnTo("/register")).toBeNull();
    expect(sanitizeReturnTo("/verify-email")).toBeNull();
    expect(sanitizeReturnTo("/forbidden")).toBeNull();
    expect(sanitizeReturnTo("/bad\npath")).toBeNull();
    expect(sanitizeReturnTo("")).toBeNull();
    expect(sanitizeReturnTo(null)).toBeNull();
  });

  it("maps default home destinations and role route permissions accurately", () => {
    expect(getDefaultHomeForRole(ROLES.CUSTOMER)).toBe("/");
    expect(getDefaultHomeForRole(ROLES.STAFF)).toBe("/operations/showtimes");
    expect(getDefaultHomeForRole(ROLES.MANAGER)).toBe("/operations/showtimes");
    expect(getDefaultHomeForRole(ROLES.ADMIN)).toBe("/admin/cinemas");

    expect(isPathAllowedForRole("/account/profile", ROLES.CUSTOMER)).toBe(true);
    expect(isPathAllowedForRole("/account/profile", ROLES.ADMIN)).toBe(false);
    expect(isPathAllowedForRole("/operations/showtimes/123/check-in", ROLES.STAFF)).toBe(true);
    expect(isPathAllowedForRole("/operations/showtimes/123/check-in", ROLES.MANAGER)).toBe(true);
    expect(isPathAllowedForRole("/operations/showtimes/123/check-in", ROLES.ADMIN)).toBe(false);
    expect(isPathAllowedForRole("/operations/reports", ROLES.STAFF)).toBe(false);
    expect(isPathAllowedForRole("/operations/reports", ROLES.MANAGER)).toBe(true);
    expect(isPathAllowedForRole("/operations/reports", ROLES.ADMIN)).toBe(true);
    expect(isPathAllowedForRole("/admin/cinemas", ROLES.MANAGER)).toBe(false);
    expect(isPathAllowedForRole("/admin/cinemas", ROLES.ADMIN)).toBe(true);
  });

  it("resolves post-login destination honoring role bounds and ignoring untrusted URLs", () => {
    expect(
      resolvePostLoginDestination("/account/bookings", ROLES.CUSTOMER),
    ).toBe("/account/bookings");
    expect(
      resolvePostLoginDestination("https://evil.example", ROLES.CUSTOMER),
    ).toBe("/");
    expect(resolvePostLoginDestination("/admin/cinemas", ROLES.STAFF)).toBe(
      "/operations/showtimes",
    );
    expect(
      resolvePostLoginDestination("/operations/showtimes/42/check-in", ROLES.ADMIN),
    ).toBe("/admin/cinemas");
  });

  it("extracts raw token from #token=<raw> and raw #<raw> fragments safely", () => {
    expect(extractVerificationTokenFromHash("#token=abcDEF123_-")).toBe(
      "abcDEF123_-",
    );
    expect(extractVerificationTokenFromHash("#rawTokenValue")).toBe(
      "rawTokenValue",
    );
    expect(extractVerificationTokenFromHash("#token=")).toBeNull();
    expect(extractVerificationTokenFromHash("#")).toBeNull();
    expect(extractVerificationTokenFromHash("")).toBeNull();
  });
});
