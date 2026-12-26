import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render } from "@testing-library/react";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
import {
  AuthSessionProvider,
  useAuthSession,
} from "../../src/features/auth/auth-context.jsx";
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
  isSafeGoogleAuthorizationUrl,
  resolvePostLoginDestination,
  sanitizeReturnTo,
} from "../../src/features/auth/redirect.js";
import {
  localizeFieldError,
  mapAuthApiError,
} from "../../src/features/auth/validation-messages.js";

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

  it("prevents a pending refresh in Tab A from restoring Account A or clearing Account B after Tab B signs in (Issue #49 Bug A)", async () => {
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

    const accountASession = {
      accessToken: "jwt-account-a-refreshed",
      expiresInSeconds: 900,
      user: {
        id: "aaaa1111-1111-4111-8111-111111111111",
        email: "customer@cinema.local",
        fullName: "Nguyễn Khách Hàng",
        role: ROLES.CUSTOMER,
        cinemaClusterId: null,
      },
    };
    const accountBSession = {
      accessToken: "jwt-account-b-login",
      expiresInSeconds: 900,
      user: {
        id: "aaaa3333-3333-4333-8333-333333333333",
        email: "manager.q1@cinema.local",
        fullName: "Lê Quản Lý Q1",
        role: ROLES.MANAGER,
        cinemaClusterId: "11111111-1111-4111-8111-111111111111",
      },
    };

    const tabASessions = vi.fn();
    const tabBSessions = vi.fn();
    const tabBCleared = vi.fn();
    const tabA = createRefreshCoordinator({
      locks: null,
      BroadcastChannelImpl: FakeBroadcastChannel,
      onExternalSession: tabASessions,
    });
    const tabB = createRefreshCoordinator({
      locks: null,
      BroadcastChannelImpl: FakeBroadcastChannel,
      onExternalSession: tabBSessions,
      onExternalCleared: tabBCleared,
    });

    // 1. Tab A starts a refresh for Account A (pending)
    /** @type {(value: any) => void} */
    let resolveStaleRefresh = () => {};
    /** @type {AbortSignal | undefined} */
    let capturedSignal;
    const staleRefreshPromise = tabA.refreshOnce({
      staleAccessToken: "jwt-account-a-old",
      refreshFn: ({ signal } = {}) => {
        capturedSignal = signal;
        return new Promise((resolve) => {
          resolveStaleRefresh = resolve;
        });
      },
    });
    await Promise.resolve();

    // 2. Tab B signs in to Account B
    tabB.broadcastSession(accountBSession);
    expect(tabASessions).toHaveBeenCalledWith(accountBSession);
    expect(capturedSignal?.aborted).toBe(true);

    // 3. Tab A's pending refresh resolves late -> MUST be discarded and never restore Account A in Tab B
    resolveStaleRefresh(accountASession);
    const staleResult = await staleRefreshPromise;
    expect(staleResult).toBeNull();
    expect(tabBSessions).not.toHaveBeenCalled();

    // 4. Even a delayed out-of-order SESSION_REFRESHED from Account A arriving on the channel MUST be rejected by Tab B
    const delayedSender = new FakeBroadcastChannel();
    delayedSender.postMessage({
      type: "SESSION_REFRESHED",
      session: accountASession,
      startedAt: Date.now() - 100,
      timestamp: Date.now(),
      startClock: 1,
      clock: 99,
    });
    expect(tabBSessions).not.toHaveBeenCalled();

    // 5. A stale refresh error (e.g. AUTH_TOKEN_REUSED) settling after Account B login MUST NOT clear Tab B
    /** @type {(err: any) => void} */
    let rejectStaleRefresh = () => {};
    const failingStaleRefresh = tabA.refreshOnce({
      staleAccessToken: "jwt-account-b-login",
      refreshFn: () =>
        new Promise((_resolve, reject) => {
          rejectStaleRefresh = reject;
        }),
    });
    await Promise.resolve();

    const accountCSession = {
      accessToken: "jwt-account-c-login",
      expiresInSeconds: 900,
      user: {
        id: "aaaa4444-4444-4444-8444-444444444444",
        email: "admin@cinema.local",
        fullName: "Phạm Quản Trị",
        role: ROLES.ADMIN,
        cinemaClusterId: null,
      },
    };
    tabB.broadcastSession(accountCSession);
    rejectStaleRefresh({
      status: 401,
      code: "AUTH_TOKEN_REUSED",
      message: "Token family revoked",
    });
    await expect(failingStaleRefresh).resolves.toBeNull();
    expect(tabBCleared).not.toHaveBeenCalled();

    delayedSender.close();
    tabA.dispose();
    tabB.dispose();
  });

  it("synchronizes immediate re-login by the same tab after logout (exact Issue #49 Bug B)", async () => {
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

    const tabBSessions = vi.fn();
    const tabBCleared = vi.fn();
    const tabA = createRefreshCoordinator({
      locks: null,
      BroadcastChannelImpl: FakeBroadcastChannel,
    });
    const tabB = createRefreshCoordinator({
      locks: null,
      BroadcastChannelImpl: FakeBroadcastChannel,
      onExternalSession: tabBSessions,
      onExternalCleared: tabBCleared,
    });

    await tabA.coordinateLogout(async () => {});
    tabA.broadcastCleared("logout");
    expect(tabBCleared).toHaveBeenCalledWith("logout");

    const reloginSession = {
      accessToken: "jwt-same-tab-relogin",
      expiresInSeconds: 900,
      user: {
        id: "aaaa1111-1111-4111-8111-111111111111",
        email: "customer@cinema.local",
        fullName: "Nguyễn Khách Hàng",
        role: ROLES.CUSTOMER,
        cinemaClusterId: null,
      },
    };
    tabA.broadcastSession(reloginSession);
    expect(tabBSessions).toHaveBeenCalledTimes(1);
    expect(tabBSessions).toHaveBeenCalledWith(reloginSession);

    tabA.dispose();
    tabB.dispose();
  });

  it("synchronizes explicit re-login across tabs after the same tab logs out, even with advanced sibling clocks or fresh tabs (Issue #49 Bug B)", async () => {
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

    const tabASessions = vi.fn();
    const tabBSessions = vi.fn();
    const tabBCleared = vi.fn();
    const tabA = createRefreshCoordinator({
      locks: null,
      BroadcastChannelImpl: FakeBroadcastChannel,
      onExternalSession: tabASessions,
    });
    const tabB = createRefreshCoordinator({
      locks: null,
      BroadcastChannelImpl: FakeBroadcastChannel,
      onExternalSession: tabBSessions,
      onExternalCleared: tabBCleared,
    });

    // Advance Tab B's local clock ahead of Tab A via local refreshes first
    await tabB.refreshOnce({
      staleAccessToken: "jwt-0",
      refreshFn: async () => ({
        accessToken: "jwt-1",
        expiresInSeconds: 900,
        user: {
          id: "aaaa1111-1111-4111-8111-111111111111",
          email: "customer@cinema.local",
          fullName: "Nguyễn Khách Hàng",
          role: ROLES.CUSTOMER,
          cinemaClusterId: null,
        },
      }),
    });

    // 1. Tab A logs out and broadcasts cleared session -> Tab B clears
    const beforeLogout = Date.now() - 250;
    await tabA.coordinateLogout(async () => {});
    tabA.broadcastCleared("logout");
    expect(tabBCleared).toHaveBeenCalledWith("logout");

    // 2. Delayed events belonging to the terminated session MUST stay rejected
    const delayedChannel = new FakeBroadcastChannel();
    delayedChannel.postMessage({
      type: "SESSION_REFRESHED",
      session: {
        accessToken: "jwt-stale-pre-logout",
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
    delayedChannel.postMessage({
      type: "SESSION_AUTHENTICATED",
      session: {
        accessToken: "jwt-stale-login-pre-logout",
        expiresInSeconds: 900,
        user: {
          id: "aaaa1111-1111-4111-8111-111111111111",
          email: "customer@cinema.local",
          fullName: "Nguyễn Khách Hàng",
          role: ROLES.CUSTOMER,
          cinemaClusterId: null,
        },
      },
      timestamp: beforeLogout,
      clock: 1,
    });
    expect(tabBSessions).not.toHaveBeenCalled();

    // 3. Tab A signs in again immediately (even within the same millisecond) -> Tab B MUST synchronize!
    const reloginSession = {
      accessToken: "jwt-relogin-after-logout",
      expiresInSeconds: 900,
      user: {
        id: "aaaa1111-1111-4111-8111-111111111111",
        email: "customer@cinema.local",
        fullName: "Nguyễn Khách Hàng",
        role: ROLES.CUSTOMER,
        cinemaClusterId: null,
      },
    };
    tabA.broadcastSession(reloginSession);
    expect(tabBSessions).toHaveBeenCalledTimes(1);
    expect(tabBSessions).toHaveBeenLastCalledWith(reloginSession);

    // 4. Subsequent token refresh from Tab B for the new session MUST work and sync back to Tab A
    const rotatedAfterRelogin = {
      ...reloginSession,
      accessToken: "jwt-relogin-rotated",
    };
    const refreshResult = await tabB.refreshOnce({
      staleAccessToken: reloginSession.accessToken,
      refreshFn: async () => rotatedAfterRelogin,
    });
    expect(refreshResult).toEqual(rotatedAfterRelogin);
    expect(tabASessions).toHaveBeenLastCalledWith(rotatedAfterRelogin);

    // 5. After another logout, a newly opened Tab C (fresh clock = 0) signing in MUST also sync to Tab B
    await tabA.coordinateLogout(async () => {});
    tabA.broadcastCleared("logout");
    await new Promise((resolve) => setTimeout(resolve, 10));

    const tabC = createRefreshCoordinator({
      locks: null,
      BroadcastChannelImpl: FakeBroadcastChannel,
    });
    const freshTabCSession = {
      accessToken: "jwt-from-brand-new-tab-c",
      expiresInSeconds: 900,
      user: {
        id: "aaaa4444-4444-4444-8444-444444444444",
        email: "admin@cinema.local",
        fullName: "Phạm Quản Trị",
        role: ROLES.ADMIN,
        cinemaClusterId: null,
      },
    };
    tabC.broadcastSession(freshTabCSession);
    expect(tabBSessions).toHaveBeenLastCalledWith(freshTabCSession);

    delayedChannel.close();
    tabC.dispose();
    tabA.dispose();
    tabB.dispose();
  });

  it("prevents a delayed refresh-error SESSION_CLEARED from blocking a newer explicit login across delayed channels", async () => {
    /** @type {Array<{ from: any, data: any }>} */
    const queue = [];
    /** @type {Set<any>} */
    const channels = new Set();
    class QueuedBroadcastChannel {
      constructor() {
        this.onmessage = null;
        channels.add(this);
      }
      postMessage(data) {
        queue.push({ from: this, data });
      }
      close() {
        channels.delete(this);
      }
    }
    function deliverNext() {
      const next = queue.shift();
      if (!next) return;
      for (const ch of channels) {
        if (ch !== next.from && ch.onmessage) {
          ch.onmessage({ data: next.data });
        }
      }
    }

    const tabASessions = vi.fn();
    const tabBSessions = vi.fn();
    const tabBCleared = vi.fn();
    const tabA = createRefreshCoordinator({
      locks: null,
      BroadcastChannelImpl: QueuedBroadcastChannel,
      onExternalSession: tabASessions,
    });
    const tabB = createRefreshCoordinator({
      locks: null,
      BroadcastChannelImpl: QueuedBroadcastChannel,
      onExternalSession: tabBSessions,
      onExternalCleared: tabBCleared,
    });

    // 1. Tab A starts refresh for Account A at t1
    /** @type {(err: any) => void} */
    let rejectTabARefresh = () => {};
    const tabARefreshPromise = tabA
      .refreshOnce({
        staleAccessToken: "jwt-a",
        refreshFn: () =>
          new Promise((_resolve, reject) => {
            rejectTabARefresh = reject;
          }),
      })
      .catch((err) => err);

    await new Promise((r) => setTimeout(r, 15));

    // 2. Tab B logs in to Account B at t2 > t1 (messages queued, not yet delivered to Tab A)
    const accountBSession = {
      accessToken: "jwt-b-newer",
      expiresInSeconds: 900,
      user: {
        id: "aaaa3333-3333-4333-8333-333333333333",
        email: "manager.q1@cinema.local",
        fullName: "Lê Quản Lý Q1",
        role: ROLES.MANAGER,
        cinemaClusterId: "11111111-1111-4111-8111-111111111111",
      },
    };
    tabB.broadcastSession(accountBSession);

    await new Promise((r) => setTimeout(r, 15));

    // 3. Before Tab A receives Tab B's login, Tab A's old refresh fails with AUTH_TOKEN_REUSED at t3 > t2
    rejectTabARefresh({
      status: 401,
      code: "AUTH_TOKEN_REUSED",
      message: "Old token reused",
    });
    await tabARefreshPromise;

    // 4. Deliver Tab A's delayed SESSION_CLEARED to Tab B FIRST, then Tab B's SESSION_AUTHENTICATED to Tab A
    const authEvent = queue.shift();
    const clearEvent = queue.shift();
    expect(authEvent?.data.type).toBe("SESSION_AUTHENTICATED");
    expect(clearEvent?.data.type).toBe("SESSION_CLEARED");

    // Deliver clear to Tab B -> Tab B must ignore it (belongs to refresh started before login)
    queue.push(/** @type {any} */ (clearEvent));
    deliverNext();
    expect(tabBCleared).not.toHaveBeenCalled();

    // Deliver Tab B's login (at t2 > t1) to Tab A -> Tab A MUST recover to Account B!
    queue.push(/** @type {any} */ (authEvent));
    deliverNext();
    expect(tabASessions).toHaveBeenCalledWith(accountBSession);

    tabA.dispose();
    tabB.dispose();
  });

  it("defers an earlier SESSION_AUTHENTICATED delivered while a later lock-holding login is pending so the later login wins even within the same millisecond", async () => {
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
    const { queue, QueuedBroadcastChannel, flushQueue, fakeLocks } =
      createQueuedCrossTabHarness();

    const customerSession = {
      accessToken: "jwt-customer-a",
      expiresInSeconds: 900,
      user: {
        id: "aaaa1111-1111-4111-8111-111111111111",
        email: "customer@cinema.local",
        fullName: "Nguyễn Khách Hàng",
        role: ROLES.CUSTOMER,
        cinemaClusterId: null,
      },
    };
    const adminSession = {
      accessToken: "jwt-admin-b",
      expiresInSeconds: 900,
      user: {
        id: "aaaa4444-4444-4444-8444-444444444444",
        email: "admin@cinema.local",
        fullName: "Phạm Quản Trị",
        role: ROLES.ADMIN,
        cinemaClusterId: null,
      },
    };

    const tabAExternalAuth = vi.fn();
    const tabBExternalAuth = vi.fn();
    const tabA = createRefreshCoordinator({
      locks: fakeLocks,
      BroadcastChannelImpl: QueuedBroadcastChannel,
      onExternalAuthenticated: tabAExternalAuth,
    });
    const tabB = createRefreshCoordinator({
      locks: fakeLocks,
      BroadcastChannelImpl: QueuedBroadcastChannel,
      onExternalAuthenticated: tabBExternalAuth,
    });

    try {
      // Advance Tab A's logical clock ahead of Tab B first to also prove clock monotonicity.
      await tabA.refreshOnce({
        staleAccessToken: "jwt-0",
        refreshFn: async () => ({ ...customerSession, accessToken: "jwt-prev-a" }),
      });
      queue.length = 0;

      /** @type {(value: any) => void} */
      let resolveLoginA = () => {};
      /** @type {(value: any) => void} */
      let resolveLoginB = () => {};
      let loginBStarted = false;

      const loginAPromise = tabA.coordinateLogin(
        () =>
          new Promise((resolve) => {
            resolveLoginA = resolve;
          }),
        () => true,
      );
      const tabBOnAuthenticated = vi.fn(() => true);
      const loginBPromise = tabB.coordinateLogin(
        () => {
          loginBStarted = true;
          return new Promise((resolve) => {
            resolveLoginB = resolve;
          });
        },
        tabBOnAuthenticated,
      );

      // 1. Let Tab A acquire the Web Lock, then complete Customer login (queuing SESSION_AUTHENTICATED) and release lock.
      await Promise.resolve();
      resolveLoginA(customerSession);
      await loginAPromise;
      await Promise.resolve();
      expect(loginBStarted).toBe(true);
      expect(queue.some((item) => item.data.type === "SESSION_AUTHENTICATED")).toBe(true);

      // 2. Deliver Tab A's queued broadcast to Tab B WHILE Tab B's Admin login is still pending.
      flushQueue();
      expect(tabBExternalAuth).not.toHaveBeenCalled();

      // 3. Tab B's Admin login resolves within the exact same millisecond -> MUST apply and broadcast Admin.
      resolveLoginB(adminSession);
      await loginBPromise;
      expect(tabBOnAuthenticated).toHaveBeenCalledWith(adminSession);

      // 4. Deliver Tab B's queued Admin broadcast to Tab A -> Tab A MUST adopt Admin.
      flushQueue();
      expect(tabAExternalAuth).toHaveBeenCalledTimes(1);
      expect(tabAExternalAuth).toHaveBeenCalledWith(adminSession);
      expect(tabBExternalAuth).not.toHaveBeenCalled();
    } finally {
      tabA.dispose();
      tabB.dispose();
      nowSpy.mockRestore();
    }
  });

  it("flushes a deferred earlier SESSION_AUTHENTICATED if a later login fails even after a completed logout, but discards it on subsequent logout or dispose", async () => {
    const { queue, QueuedBroadcastChannel, flushQueue, fakeLocks } =
      createQueuedCrossTabHarness();

    const customerSession = {
      accessToken: "jwt-customer-a",
      expiresInSeconds: 900,
      user: {
        id: "aaaa1111-1111-4111-8111-111111111111",
        email: "customer@cinema.local",
        fullName: "Nguyễn Khách Hàng",
        role: ROLES.CUSTOMER,
        cinemaClusterId: null,
      },
    };
    const adminSession = {
      accessToken: "jwt-admin-b",
      expiresInSeconds: 900,
      user: {
        id: "aaaa4444-4444-4444-8444-444444444444",
        email: "admin@cinema.local",
        fullName: "Phạm Quản Trị",
        role: ROLES.ADMIN,
        cinemaClusterId: null,
      },
    };

    // Case 1: Completed logout in both tabs first -> later login fails (401) -> Tab B adopts Tab A's newer deferred Customer session.
    const tabACleared = vi.fn();
    const tabBCleared = vi.fn();
    const tabBExternalAuth = vi.fn();
    const tabA = createRefreshCoordinator({
      locks: fakeLocks,
      BroadcastChannelImpl: QueuedBroadcastChannel,
      onExternalCleared: tabACleared,
    });
    const tabB = createRefreshCoordinator({
      locks: fakeLocks,
      BroadcastChannelImpl: QueuedBroadcastChannel,
      onExternalAuthenticated: tabBExternalAuth,
      onExternalCleared: tabBCleared,
    });

    await tabA.coordinateLogout(async () => {});
    tabA.broadcastCleared("logout");
    await tabB.coordinateLogout(async () => {});
    tabB.broadcastCleared("logout");
    flushQueue();
    expect(tabACleared).toHaveBeenCalledWith("logout");
    expect(tabBCleared).toHaveBeenCalledWith("logout");

    /** @type {(value: any) => void} */
    let resolveLoginA = () => {};
    /** @type {(err: any) => void} */
    let rejectLoginB = () => {};
    const loginAPromise = tabA.coordinateLogin(
      () =>
        new Promise((resolve) => {
          resolveLoginA = resolve;
        }),
      () => true,
    );
    const loginBPromise = tabB.coordinateLogin(
      () =>
        new Promise((_resolve, reject) => {
          rejectLoginB = reject;
        }),
      () => true,
    );

    await Promise.resolve();
    resolveLoginA(customerSession);
    await loginAPromise;
    await Promise.resolve();

    // Deliver A's Customer broadcast while B's login is still pending -> deferred.
    flushQueue();
    expect(tabBExternalAuth).not.toHaveBeenCalled();

    // B's login rejects -> newer deferred Customer session is flushed to Tab B despite prior completed logout.
    rejectLoginB({ status: 401, code: "AUTH_INVALID_CREDENTIALS" });
    await expect(loginBPromise).rejects.toMatchObject({
      code: "AUTH_INVALID_CREDENTIALS",
    });
    expect(tabBExternalAuth).toHaveBeenCalledTimes(1);
    expect(tabBExternalAuth).toHaveBeenCalledWith(customerSession);

    // Adopting the deferred login clears terminatedByClear so subsequent refresh works in Tab B.
    const rotatedCustomerSession = {
      ...customerSession,
      accessToken: "jwt-customer-a-rotated",
    };
    await expect(
      tabB.refreshOnce({
        staleAccessToken: customerSession.accessToken,
        refreshFn: async () => rotatedCustomerSession,
      }),
    ).resolves.toEqual(rotatedCustomerSession);

    // Case 2a: Subsequent remote logout arrives while B's login is pending -> discards BOTH B's resolved login AND A's deferred auth.
    tabBExternalAuth.mockClear();
    queue.length = 0;

    /** @type {(value: any) => void} */
    let resolveLoginA2 = () => {};
    /** @type {(value: any) => void} */
    let resolveLoginB2 = () => {};
    const loginA2 = tabA.coordinateLogin(
      () =>
        new Promise((resolve) => {
          resolveLoginA2 = resolve;
        }),
      () => true,
    );
    const tabBOnAuth2 = vi.fn(() => true);
    const loginB2 = tabB.coordinateLogin(
      () =>
        new Promise((resolve) => {
          resolveLoginB2 = resolve;
        }),
      tabBOnAuth2,
    );

    await Promise.resolve();
    resolveLoginA2({ ...customerSession, accessToken: "jwt-customer-a2" });
    await loginA2;
    await Promise.resolve();

    // Deliver A's Customer broadcast while B holds lock -> deferred.
    flushQueue();
    expect(tabBExternalAuth).not.toHaveBeenCalled();

    // Tab A starts logout (queues LOGOUT_STARTED & waits on Web Lock behind Tab B).
    const logoutAPromise = tabA.coordinateLogout(async () => {});
    flushQueue();

    // Tab B's Admin login resolves after LOGOUT_STARTED arrived -> MUST be discarded & deferred auth MUST NOT flush.
    resolveLoginB2(adminSession);
    await loginB2;
    await logoutAPromise;
    tabA.broadcastCleared("logout");
    flushQueue();

    expect(tabBOnAuth2).not.toHaveBeenCalled();
    expect(tabBExternalAuth).not.toHaveBeenCalled();

    // Case 2b: Subsequent remote logout arrives while B's login is pending and B's login FAILS -> deferred auth MUST stay rejected.
    tabBExternalAuth.mockClear();
    queue.length = 0;

    /** @type {(value: any) => void} */
    let resolveLoginA2b = () => {};
    /** @type {(err: any) => void} */
    let rejectLoginB2b = () => {};
    const loginA2b = tabA.coordinateLogin(
      () =>
        new Promise((resolve) => {
          resolveLoginA2b = resolve;
        }),
      () => true,
    );
    const loginB2b = tabB.coordinateLogin(
      () =>
        new Promise((_resolve, reject) => {
          rejectLoginB2b = reject;
        }),
      () => true,
    );

    await Promise.resolve();
    resolveLoginA2b({ ...customerSession, accessToken: "jwt-customer-a2b" });
    await loginA2b;
    await Promise.resolve();

    // Deliver A's Customer broadcast while B holds lock -> deferred.
    flushQueue();
    expect(tabBExternalAuth).not.toHaveBeenCalled();

    // Subsequent logout starts in Tab A and notifies Tab B before B's login fails.
    const logoutA2bPromise = tabA.coordinateLogout(async () => {});
    flushQueue();

    rejectLoginB2b({ status: 401, code: "AUTH_INVALID_CREDENTIALS" });
    await expect(loginB2b).rejects.toMatchObject({
      code: "AUTH_INVALID_CREDENTIALS",
    });
    await logoutA2bPromise;
    tabA.broadcastCleared("logout");
    flushQueue();

    expect(tabBExternalAuth).not.toHaveBeenCalled();

    // Case 2c: Subsequent local logout in Tab B while B's login is pending and B's login FAILS -> deferred auth MUST stay rejected.
    tabBExternalAuth.mockClear();
    queue.length = 0;

    /** @type {(value: any) => void} */
    let resolveLoginA2c = () => {};
    /** @type {(err: any) => void} */
    let rejectLoginB2c = () => {};
    const loginA2c = tabA.coordinateLogin(
      () =>
        new Promise((resolve) => {
          resolveLoginA2c = resolve;
        }),
      () => true,
    );
    const loginB2c = tabB.coordinateLogin(
      () =>
        new Promise((_resolve, reject) => {
          rejectLoginB2c = reject;
        }),
      () => true,
    );

    await Promise.resolve();
    resolveLoginA2c({ ...customerSession, accessToken: "jwt-customer-a2c" });
    await loginA2c;
    await Promise.resolve();

    flushQueue();
    expect(tabBExternalAuth).not.toHaveBeenCalled();

    const logoutB2cPromise = tabB.coordinateLogout(async () => {});
    flushQueue();

    rejectLoginB2c({ status: 401, code: "AUTH_INVALID_CREDENTIALS" });
    await expect(loginB2c).rejects.toMatchObject({
      code: "AUTH_INVALID_CREDENTIALS",
    });
    await logoutB2cPromise;
    tabB.broadcastCleared("logout");
    flushQueue();

    expect(tabBExternalAuth).not.toHaveBeenCalled();

    // Case 3: dispose() while login is pending clears deferred auth so it is never flushed after unmount.
    const tabCExternalAuth = vi.fn();
    const tabC = createRefreshCoordinator({
      locks: fakeLocks,
      BroadcastChannelImpl: QueuedBroadcastChannel,
      onExternalAuthenticated: tabCExternalAuth,
    });
    queue.length = 0;

    /** @type {(value: any) => void} */
    let resolveLoginA3 = () => {};
    /** @type {(err: any) => void} */
    let rejectLoginC = () => {};
    const loginA3 = tabA.coordinateLogin(
      () =>
        new Promise((resolve) => {
          resolveLoginA3 = resolve;
        }),
      () => true,
    );
    const loginC = tabC.coordinateLogin(
      () =>
        new Promise((_resolve, reject) => {
          rejectLoginC = reject;
        }),
      () => true,
    );

    await Promise.resolve();
    resolveLoginA3({ ...customerSession, accessToken: "jwt-customer-a3" });
    await loginA3;
    await Promise.resolve();

    flushQueue();
    tabC.dispose();
    rejectLoginC({ status: 401, code: "AUTH_INVALID_CREDENTIALS" });
    await expect(loginC).rejects.toMatchObject({
      code: "AUTH_INVALID_CREDENTIALS",
    });
    expect(tabCExternalAuth).not.toHaveBeenCalled();

    tabA.dispose();
    tabB.dispose();
  });
});

function createQueuedCrossTabHarness() {
  /** @type {Array<{ from: any, data: any }>} */
  const queue = [];
  /** @type {Set<any>} */
  const channels = new Set();
  class QueuedBroadcastChannel {
    constructor() {
      this.onmessage = null;
      channels.add(this);
    }
    postMessage(data) {
      queue.push({ from: this, data });
    }
    close() {
      channels.delete(this);
    }
  }
  function flushQueue() {
    while (queue.length > 0) {
      const next = queue.shift();
      if (!next) break;
      for (const ch of channels) {
        if (ch !== next.from && ch.onmessage) {
          ch.onmessage({ data: next.data });
        }
      }
    }
  }
  let lockChain = Promise.resolve();
  const fakeLocks = {
    request(_name, callback) {
      const run = lockChain.then(() => callback());
      lockChain = run.catch(() => {});
      return run;
    },
  };
  return { queue, QueuedBroadcastChannel, flushQueue, fakeLocks };
}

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

  it("localizes change-password validation errors and maps change_password API errors into Vietnamese", () => {
    expect(
      localizeFieldError(
        "newPassword",
        "New password must be different from current password",
      ),
    ).toMatch(/khác mật khẩu hiện tại/i);
    expect(localizeFieldError("currentPassword", "Password is required")).toMatch(
      /mật khẩu hiện tại/i,
    );
    expect(
      localizeFieldError("newPassword", "Password must be at least 8 UTF-8 bytes"),
    ).toMatch(/8 byte UTF-8/i);

    const wrongCurrent = mapAuthApiError(
      { status: 401, code: ERROR_CODES.AUTH_INVALID_CREDENTIALS },
      "change_password",
    );
    expect(wrongCurrent.title).toMatch(/mật khẩu hiện tại/i);

    const googleOnly = mapAuthApiError(
      { status: 403, code: ERROR_CODES.AUTH_FORBIDDEN },
      "change_password",
    );
    expect(googleOnly.message).toMatch(/Google|mật khẩu cục bộ/i);

    const rateLimited = mapAuthApiError(
      { status: 429, code: ERROR_CODES.RATE_LIMIT_EXCEEDED, retryAfterSeconds: 45 },
      "change_password",
    );
    expect(rateLimited.variant).toBe("warning");
    expect(rateLimited.message).toContain("45 giây");
  });

  it("treats password_changed as explicit cross-tab session termination without Web Storage", async () => {
    const localSetSpy = vi.spyOn(Storage.prototype, "setItem");
    /** @type {Set<(event: { data: any }) => void>} */
    const bus = new Set();
    class FakeChannel {
      constructor() {
        /** @type {((event: { data: any }) => void) | null} */
        this.onmessage = null;
        this._handler = (event) => {
          this.onmessage?.(event);
        };
        bus.add(this._handler);
      }
      postMessage(data) {
        for (const fn of bus) {
          if (fn !== this._handler) {
            fn({ data });
          }
        }
      }
      close() {
        bus.delete(this._handler);
      }
    }

    const onExternalCleared = vi.fn();
    const tabA = createRefreshCoordinator({
      locks: null,
      BroadcastChannelImpl: /** @type {any} */ (FakeChannel),
    });
    const tabB = createRefreshCoordinator({
      locks: null,
      BroadcastChannelImpl: /** @type {any} */ (FakeChannel),
      onExternalCleared,
    });

    await tabA.coordinateLogin(
      async () => ({
        accessToken: "jwt-a",
        expiresInSeconds: 900,
        user: {
          id: "aaaa1111-1111-4111-8111-111111111111",
          email: "customer@cinema.local",
          fullName: "Nguyễn Khách Hàng",
          role: ROLES.CUSTOMER,
          cinemaClusterId: null,
          hasLocalPassword: true,
        },
      }),
      () => true,
    );
    // Simulate password_changed clear broadcast from a different session lineage or older startedAt
    tabA.broadcastCleared("password_changed", {
      sessionId: "prior-session-lineage",
      startedAt: 1,
    });

    expect(onExternalCleared).toHaveBeenCalledWith("password_changed");
    expect(localSetSpy).not.toHaveBeenCalled();
    localSetSpy.mockRestore();
    tabA.dispose();
    tabB.dispose();
  });

  it("blocks /forgot-password and /reset-password in sanitizeReturnTo and maps forgot_password/reset_password errors into Vietnamese", () => {
    expect(sanitizeReturnTo("/forgot-password")).toBeNull();
    expect(sanitizeReturnTo("/reset-password")).toBeNull();
    expect(sanitizeReturnTo("/reset-password#token=abc")).toBeNull();

    const forgot429 = mapAuthApiError(
      { status: 429, code: ERROR_CODES.RATE_LIMIT_EXCEEDED, retryAfterSeconds: 55 },
      "forgot_password",
    );
    expect(forgot429.variant).toBe("warning");
    expect(forgot429.message).toContain("55 giây");

    const reset400 = mapAuthApiError(
      { status: 400, code: ERROR_CODES.AUTH_VERIFICATION_INVALID },
      "reset_password",
    );
    expect(reset400.variant).toBe("error");
    expect(reset400.title).toMatch(/đặt lại mật khẩu/i);
    expect(reset400.message).toMatch(/hết hạn|sử dụng|không hợp lệ/i);

    const reset429 = mapAuthApiError(
      { status: 429, code: ERROR_CODES.RATE_LIMIT_EXCEEDED, retryAfterSeconds: 40 },
      "reset_password",
    );
    expect(reset429.variant).toBe("warning");
    expect(reset429.message).toContain("40 giây");
  });

  it("blocks /auth/google/callback in sanitizeReturnTo and validates authorizationUrl safety across HTTPS/prod vs local HTTP stub", () => {
    expect(sanitizeReturnTo("/auth/google/callback")).toBeNull();
    expect(
      sanitizeReturnTo("/auth/google/callback?code=secret&state=opaque"),
    ).toBeNull();

    expect(typeof isSafeGoogleAuthorizationUrl).toBe("function");

    // Production / HTTPS page: strictly requires https:
    expect(
      isSafeGoogleAuthorizationUrl(
        "https://accounts.google.com/o/oauth2/v2/auth?client_id=test&state=abc",
        { requireHttps: true },
      ),
    ).toBe(true);
    expect(
      isSafeGoogleAuthorizationUrl(
        "http://google-oidc-stub:4099/o/oauth2/v2/auth?state=abc",
        { requireHttps: true },
      ),
    ).toBe(false);
    expect(
      isSafeGoogleAuthorizationUrl("http://accounts.google.com/o/oauth2/v2/auth", {
        requireHttps: true,
      }),
    ).toBe(false);

    // Local dev / Docker E2E HTTP page: permits http: stub and https:, still rejects unsafe schemes
    expect(
      isSafeGoogleAuthorizationUrl(
        "http://google-oidc-stub:4099/o/oauth2/v2/auth?state=abc",
        { requireHttps: false },
      ),
    ).toBe(true);
    expect(
      isSafeGoogleAuthorizationUrl(
        "https://accounts.google.com/o/oauth2/v2/auth?state=abc",
        { requireHttps: false },
      ),
    ).toBe(true);

    // Dangerous schemes, credentials, relative paths, control chars always rejected
    for (const unsafeUrl of [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "blob:https://accounts.google.com/123",
      "ftp://accounts.google.com/auth",
      "//accounts.google.com/o/oauth2/v2/auth",
      "/o/oauth2/v2/auth",
      "https://user:pass@accounts.google.com/o/oauth2/v2/auth",
      "https://accounts.google.com/o/oauth2/v2/auth\r\nSet-Cookie: a=1",
      "",
      null,
      undefined,
    ]) {
      expect(
        isSafeGoogleAuthorizationUrl(unsafeUrl, { requireHttps: true }),
      ).toBe(false);
      expect(
        isSafeGoogleAuthorizationUrl(unsafeUrl, { requireHttps: false }),
      ).toBe(false);
    }
  });

  it("maps all five AUTH_OAUTH_* error codes and rate limits into safe Vietnamese UI alerts", () => {
    const invalid = mapAuthApiError(
      { status: 401, code: ERROR_CODES.AUTH_OAUTH_INVALID },
      "google_oauth",
    );
    expect(invalid.variant).toBe("error");
    expect(invalid.title).toMatch(/google/i);
    expect(invalid.message).toMatch(/không hợp lệ|hết hạn/i);

    const cancelled = mapAuthApiError(
      { status: 400, code: ERROR_CODES.AUTH_OAUTH_CANCELLED },
      "google_oauth",
    );
    expect(cancelled.variant).toBe("info");
    expect(cancelled.title).toMatch(/đã hủy/i);
    expect(cancelled.message).toMatch(/google/i);

    const ineligible = mapAuthApiError(
      { status: 403, code: ERROR_CODES.AUTH_OAUTH_INELIGIBLE },
      "google_oauth",
    );
    expect(ineligible.variant).toBe("error");
    expect(ineligible.title).toMatch(/không thể đăng nhập bằng google/i);
    expect(ineligible.message).toMatch(/đăng nhập|đăng ký/i);
    expect(ineligible.message).not.toMatch(/admin|staff|manager|locked|bị khóa/i);

    const linkConflict = mapAuthApiError(
      { status: 409, code: ERROR_CODES.AUTH_OAUTH_LINK_CONFLICT },
      "google_link",
    );
    expect(linkConflict.variant).toBe("error");
    expect(linkConflict.title).toMatch(/không thể liên kết/i);
    expect(linkConflict.message).toMatch(/khớp|được liên kết|giữ nguyên/i);

    const unavailable = mapAuthApiError(
      { status: 503, code: ERROR_CODES.AUTH_OAUTH_UNAVAILABLE },
      "google_oauth",
    );
    expect(unavailable.variant).toBe("warning");
    expect(unavailable.title).toMatch(/tạm thời không khả dụng/i);
    expect(unavailable.message).toMatch(/email và mật khẩu|thử lại/i);

    const rateLimited = mapAuthApiError(
      { status: 429, code: ERROR_CODES.RATE_LIMIT_EXCEEDED, retryAfterSeconds: 30 },
      "google_oauth",
    );
    expect(rateLimited.variant).toBe("warning");
    expect(rateLimited.message).toContain("30 giây");

    const wrongLinkPwd = mapAuthApiError(
      { status: 401, code: ERROR_CODES.AUTH_INVALID_CREDENTIALS },
      "google_link",
    );
    expect(wrongLinkPwd.variant).toBe("error");
    expect(wrongLinkPwd.title).toMatch(/mật khẩu hiện tại không đúng/i);

    const revokedLink = mapAuthApiError(
      { status: 401, code: ERROR_CODES.AUTH_SESSION_REVOKED },
      "google_link",
    );
    expect(revokedLink.variant).toBe("error");
    expect(revokedLink.title).toMatch(/phiên đăng nhập/i);
  });

  it("coordinates completeGoogleSignInSession across tabs via BroadcastChannel without writing Web Storage", async () => {
    const localSetSpy = vi.spyOn(Storage.prototype, "setItem");
    const origBroadcastChannel = globalThis.BroadcastChannel;
    /** @type {Set<(event: { data: any }) => void>} */
    const bus = new Set();
    class FakeChannel {
      constructor() {
        /** @type {((event: { data: any }) => void) | null} */
        this.onmessage = null;
        this._handler = (event) => {
          this.onmessage?.(event);
        };
        bus.add(this._handler);
      }
      postMessage(data) {
        for (const fn of bus) {
          if (fn !== this._handler) fn({ data });
        }
      }
      close() {
        bus.delete(this._handler);
      }
    }
    globalThis.BroadcastChannel = /** @type {any} */ (FakeChannel);

    const siblingReceived = vi.fn();
    const siblingTab = createRefreshCoordinator({
      locks: null,
      BroadcastChannelImpl: /** @type {any} */ (FakeChannel),
      onExternalAuthenticated: siblingReceived,
    });

    /** @type {any} */
    let capturedCtx = null;
    function Observer() {
      capturedCtx = useAuthSession();
      return null;
    }

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    try {
      render(
        createElement(
          QueryClientProvider,
          { client: queryClient },
          createElement(
            AuthSessionProvider,
            {
              initialState: {
                status: "unauthenticated",
                accessToken: null,
                expiresAt: null,
                user: null,
                lastReason: null,
                refreshBlocked: false,
              },
              skipBootstrap: true,
              authApi: {
                login: vi.fn(),
                refresh: vi.fn(),
                logout: vi.fn(),
                requestAuthorized: vi.fn(),
              },
            },
            createElement(Observer),
          ),
        ),
      );

      expect(typeof capturedCtx?.completeGoogleSignInSession).toBe("function");

      const googleSession = {
        accessToken: "jwt-google-signin",
        expiresInSeconds: 900,
        user: {
          id: "aaaa5555-5555-4555-8555-555555555555",
          email: "google.customer@gmail.com",
          fullName: "Nguyễn Google",
          role: ROLES.CUSTOMER,
          cinemaClusterId: null,
          hasLocalPassword: false,
        },
      };

      await act(async () => {
        await capturedCtx.completeGoogleSignInSession(googleSession);
      });

      expect(capturedCtx.status).toBe("authenticated");
      expect(capturedCtx.accessToken).toBe("jwt-google-signin");
      expect(capturedCtx.user).toEqual(googleSession.user);
      expect(siblingReceived).toHaveBeenCalledWith(googleSession);
      expect(localSetSpy).not.toHaveBeenCalled();
      expect(window.localStorage.length).toBe(0);
      expect(window.sessionStorage.length).toBe(0);
    } finally {
      siblingTab.dispose();
      globalThis.BroadcastChannel = origBroadcastChannel;
      localSetSpy.mockRestore();
    }
  });
});
