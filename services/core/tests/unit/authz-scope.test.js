import { describe, expect, it, vi } from "vitest";
import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
import { authorize } from "../../src/middlewares/authorize.js";
import {
  assertClusterAccess,
  getScopedClusterFilter,
  scopeToCinema,
} from "../../src/middlewares/scope-to-cinema.js";

const CLUSTER_A = "11111111-1111-4111-8111-111111111111";
const CLUSTER_B = "22222222-2222-4222-8222-222222222222";

function runMiddleware(middleware, req) {
  const next = vi.fn();
  middleware(req, /** @type {any} */ ({}), next);
  return next;
}

describe("Core authorize & scopeToCinema unit tests", () => {
  it("authorize allows requests whose authenticated role is in allowedRoles", () => {
    const mw = authorize(ROLES.STAFF, ROLES.MANAGER);
    const next = runMiddleware(mw, {
      auth: { userId: "u1", role: ROLES.STAFF, cinemaClusterId: CLUSTER_A },
    });
    expect(next).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledWith();
  });

  it("authorize rejects mismatched roles with 403 AUTH_FORBIDDEN", () => {
    const mw = authorize(ROLES.STAFF, ROLES.MANAGER);
    const next = runMiddleware(mw, {
      auth: { userId: "u2", role: ROLES.ADMIN, cinemaClusterId: null },
    });
    expect(next).toHaveBeenCalledTimes(1);
    expect(next.mock.calls[0][0]).toMatchObject({
      statusCode: 403,
      code: ERROR_CODES.AUTH_FORBIDDEN,
    });
  });

  it("authorize rejects unauthenticated requests with 401 AUTH_UNAUTHORIZED", () => {
    const mw = authorize(ROLES.ADMIN);
    const next = runMiddleware(mw, {});
    expect(next.mock.calls[0][0]).toMatchObject({
      statusCode: 401,
      code: ERROR_CODES.AUTH_UNAUTHORIZED,
    });
  });

  it("authorize throws eagerly when configured with an unknown role", () => {
    expect(() => authorize("superadmin")).toThrow(/Invalid role/);
    expect(() => authorize()).toThrow(/At least one/);
  });

  it("scopeToCinema binds server cinemaClusterId for staff/manager and ignores client filters", () => {
    const req = /** @type {any} */ ({
      auth: { userId: "u1", role: ROLES.MANAGER, cinemaClusterId: CLUSTER_A },
      query: { cinemaClusterId: CLUSTER_B },
      body: { cinemaClusterId: CLUSTER_B },
      params: {},
    });
    const next = runMiddleware(scopeToCinema(), req);
    expect(next).toHaveBeenCalledWith();
    expect(req.scope).toEqual({
      cinemaClusterId: CLUSTER_A,
      isSystemWide: false,
    });
  });

  it("scopeToCinema returns 404 RESOURCE_NOT_FOUND when clusterParam points to another cluster", () => {
    const req = /** @type {any} */ ({
      auth: { userId: "u1", role: ROLES.STAFF, cinemaClusterId: CLUSTER_A },
      params: { cinemaClusterId: CLUSTER_B },
    });
    const next = runMiddleware(
      scopeToCinema({ clusterParam: "cinemaClusterId" }),
      req,
    );
    expect(next.mock.calls[0][0]).toMatchObject({
      statusCode: 404,
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
    });
  });

  it("scopeToCinema grants system-wide scope to admin and denies customer with 403", () => {
    const adminReq = /** @type {any} */ ({
      auth: { userId: "a1", role: ROLES.ADMIN, cinemaClusterId: null },
      params: { cinemaClusterId: CLUSTER_B },
    });
    const adminNext = runMiddleware(
      scopeToCinema({ clusterParam: "cinemaClusterId" }),
      adminReq,
    );
    expect(adminNext).toHaveBeenCalledWith();
    expect(adminReq.scope).toEqual({
      cinemaClusterId: null,
      isSystemWide: true,
    });

    const customerReq = /** @type {any} */ ({
      auth: { userId: "c1", role: ROLES.CUSTOMER, cinemaClusterId: null },
      params: {},
    });
    const customerNext = runMiddleware(scopeToCinema(), customerReq);
    expect(customerNext.mock.calls[0][0]).toMatchObject({
      statusCode: 403,
      code: ERROR_CODES.AUTH_FORBIDDEN,
    });
  });

  it("assertClusterAccess returns 404 RESOURCE_NOT_FOUND on cross-cluster or missing resource", () => {
    const staffReq = /** @type {any} */ ({
      scope: { cinemaClusterId: CLUSTER_A, isSystemWide: false },
    });
    expect(() => assertClusterAccess(staffReq, CLUSTER_A)).not.toThrow();
    expect(() => assertClusterAccess(staffReq, CLUSTER_B)).toThrow(
      expect.objectContaining({
        statusCode: 404,
        code: ERROR_CODES.RESOURCE_NOT_FOUND,
      }),
    );
    expect(() => assertClusterAccess(staffReq, null)).toThrow(
      expect.objectContaining({
        statusCode: 404,
        code: ERROR_CODES.RESOURCE_NOT_FOUND,
      }),
    );

    const adminReq = /** @type {any} */ ({
      scope: { cinemaClusterId: null, isSystemWide: true },
    });
    expect(() => assertClusterAccess(adminReq, CLUSTER_B)).not.toThrow();
  });

  it("getScopedClusterFilter always forces server cluster for staff/manager and respects optional filter for admin", () => {
    const managerReq = /** @type {any} */ ({
      scope: { cinemaClusterId: CLUSTER_A, isSystemWide: false },
    });
    expect(getScopedClusterFilter(managerReq, CLUSTER_B)).toEqual({
      cinema_cluster_id: CLUSTER_A,
    });

    const adminReq = /** @type {any} */ ({
      scope: { cinemaClusterId: null, isSystemWide: true },
    });
    expect(getScopedClusterFilter(adminReq)).toEqual({});
    expect(getScopedClusterFilter(adminReq, CLUSTER_B)).toEqual({
      cinema_cluster_id: CLUSTER_B,
    });
  });
});
