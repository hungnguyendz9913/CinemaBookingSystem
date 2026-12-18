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

  it("handles LOGOUT_FAILED by clearing RAM credentials and blocking silent auto-refresh", () => {
    const signedIn = authReducer(initialAuthState, {
      type: AUTH_ACTIONS.AUTHENTICATED,
      payload: {
        accessToken: "jwt-active",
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

    const failed = authReducer(signedIn, { type: AUTH_ACTIONS.LOGOUT_FAILED });
    expect(failed.status).toBe("unauthenticated");
    expect(failed.accessToken).toBeNull();
    expect(failed.user).toBeNull();
    expect(failed.lastReason).toBe("logout_failed");
    expect(failed.refreshBlocked).toBe(true);

    // CHECK_START must stay blocked until explicit login or successful retry logout
    const retryCheck = authReducer(failed, { type: AUTH_ACTIONS.CHECK_START });
    expect(retryCheck).toBe(failed);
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

  it("coordinates logout with in-flight refresh, aborts pending lock holder, and discards late refresh responses", async () => {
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

    let lockChain = Promise.resolve();
    const fakeLocks = {
      request(_name, callback) {
        const run = lockChain.then(() => callback({ name: _name }));
        lockChain = run.catch(() => {});
        return run;
      },
    };

    const siblingSessionSpy = vi.fn();
    const tab1 = createRefreshCoordinator({
      locks: fakeLocks,
      BroadcastChannelImpl: FakeBroadcastChannel,
    });
    const tab2 = createRefreshCoordinator({
      locks: fakeLocks,
      BroadcastChannelImpl: FakeBroadcastChannel,
      onExternalSession: siblingSessionSpy,
    });

    /** @type {(value: any) => void} */
    let resolveStaleRefresh = () => {};
    /** @type {AbortSignal | undefined} */
    let capturedSignal;
    const refreshFn = vi.fn(
      ({ signal } = {}) => {
        capturedSignal = signal;
        return new Promise((resolve) => {
          resolveStaleRefresh = resolve;
        });
      },
    );

    const pendingRefresh = tab1.refreshOnce({
      staleAccessToken: "old-jwt",
      refreshFn,
    });
    await Promise.resolve();
    expect(refreshFn).toHaveBeenCalledTimes(1);

    const logoutFn = vi.fn().mockResolvedValue(undefined);
    await tab1.coordinateLogout(logoutFn);
    expect(capturedSignal?.aborted).toBe(true);
    expect(logoutFn).toHaveBeenCalledTimes(1);

    // Late refresh resolves AFTER logout -> must be discarded and never broadcast
    resolveStaleRefresh({
      accessToken: "zombie-jwt",
      expiresInSeconds: 900,
      user: {
        id: "aaaa1111-1111-4111-8111-111111111111",
        email: "customer@cinema.local",
        fullName: "Nguyễn Khách Hàng",
        role: ROLES.CUSTOMER,
        cinemaClusterId: null,
      },
    });
    const refreshResult = await pendingRefresh;
    expect(refreshResult).toBeNull();
    expect(siblingSessionSpy).not.toHaveBeenCalled();

    tab1.dispose();
    tab2.dispose();
  });

  it("ignores delayed cross-tab SESSION_REFRESHED events after logout but accepts subsequent explicit login", async () => {
    /** @type {Array<{ handler: (event: { data: any }) => void }>} */
    const subscribers = [];
    class FakeBroadcastChannel {
      constructor() {
        this.onmessage = null;
        this._entry = {
          handler: (event) => {
            if (this.onmessage) this.onmessage(event);
          },
        };
        subscribers.push(this._entry);
      }
      postMessage(data) {
        for (const sub of subscribers) {
          if (sub !== this._entry) sub.handler({ data });
        }
      }
      close() {
        const idx = subscribers.indexOf(this._entry);
        if (idx >= 0) subscribers.splice(idx, 1);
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

    const beforeLogout = Date.now() - 500;
    await tab2.coordinateLogout(async () => {});
    tab2.broadcastCleared("logout");

    // Simulate a delayed SESSION_REFRESHED arriving from another tab after logout
    const delayedChannel = new FakeBroadcastChannel();
    delayedChannel.postMessage({
      type: "SESSION_REFRESHED",
      session: {
        accessToken: "delayed-stale-jwt",
        expiresInSeconds: 900,
        user: {
          id: "aaaa1111-1111-4111-8111-111111111111",
          email: "customer@cinema.local",
          fullName: "Nguyễn Khách Hàng",
          role: ROLES.CUSTOMER,
          cinemaClusterId: null,
        },
      },
      startedAt: beforeLogout,
      timestamp: Date.now(),
      startClock: 1,
      clock: 1,
    });
    expect(onExternalSession).not.toHaveBeenCalled();

    // A fresh explicit login AFTER logout MUST still synchronize cleanly
    const freshLogin = {
      accessToken: "fresh-post-logout-jwt",
      expiresInSeconds: 900,
      user: {
        id: "aaaa4444-4444-4444-8444-444444444444",
        email: "admin@cinema.local",
        fullName: "Phạm Quản Trị",
        role: ROLES.ADMIN,
        cinemaClusterId: null,
      },
    };
    tab1.broadcastSession(freshLogin);
    expect(onExternalSession).toHaveBeenCalledWith(freshLogin);

    delayedChannel.close();
    tab1.dispose();
    tab2.dispose();
  });

  it("short-circuits refreshOnce and keeps rejecting delayed SESSION_REFRESHED while coordinateLogout is in progress", async () => {
    /** @type {Array<{ handler: (event: { data: any }) => void }>} */
    const subscribers = [];
    class FakeBroadcastChannel {
      constructor() {
        this.onmessage = null;
        this._entry = {
          handler: (event) => {
            if (this.onmessage) this.onmessage(event);
          },
        };
        subscribers.push(this._entry);
      }
      postMessage(data) {
        for (const sub of subscribers) {
          if (sub !== this._entry) sub.handler({ data });
        }
      }
      close() {
        const idx = subscribers.indexOf(this._entry);
        if (idx >= 0) subscribers.splice(idx, 1);
      }
    }

    const onExternalSession = vi.fn();
    const coordinator = createRefreshCoordinator({
      locks: null,
      BroadcastChannelImpl: FakeBroadcastChannel,
      onExternalSession,
    });
    const externalSender = new FakeBroadcastChannel();

    /** @type {() => void} */
    let finishLogout = () => {};
    const logoutPromise = coordinator.coordinateLogout(
      () =>
        new Promise((resolve) => {
          finishLogout = () => resolve(undefined);
        }),
    );

    const refreshFn = vi.fn().mockResolvedValue({
      accessToken: "should-never-run",
      expiresInSeconds: 900,
      user: {
        id: "aaaa1111-1111-4111-8111-111111111111",
        email: "customer@cinema.local",
        fullName: "Nguyễn Khách Hàng",
        role: ROLES.CUSTOMER,
        cinemaClusterId: null,
      },
    });

    // Triggering refreshOnce mid-logout must return null immediately without calling refreshFn
    const midLogoutRefresh = await coordinator.refreshOnce({
      staleAccessToken: "old-jwt",
      refreshFn,
    });
    expect(midLogoutRefresh).toBeNull();
    expect(refreshFn).not.toHaveBeenCalled();

    // Delayed SESSION_REFRESHED arriving while logout is still pending must stay rejected
    externalSender.postMessage({
      type: "SESSION_REFRESHED",
      session: {
        accessToken: "delayed-mid-logout-jwt",
        expiresInSeconds: 900,
        user: {
          id: "aaaa1111-1111-4111-8111-111111111111",
          email: "customer@cinema.local",
          fullName: "Nguyễn Khách Hàng",
          role: ROLES.CUSTOMER,
          cinemaClusterId: null,
        },
      },
      startedAt: Date.now() + 1000,
      timestamp: Date.now() + 1000,
      startClock: 99,
      clock: 99,
    });
    expect(onExternalSession).not.toHaveBeenCalled();

    finishLogout();
    await logoutPromise;

    externalSender.close();
    coordinator.dispose();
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
