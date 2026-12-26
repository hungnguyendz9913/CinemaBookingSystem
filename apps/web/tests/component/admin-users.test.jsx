import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ROLES } from "@cinema-booking-system/shared/contracts";
import { AuthSessionProvider } from "../../src/features/auth/auth-context.jsx";
import { createAppRoutes } from "../../src/routes/router.jsx";

afterEach(() => sessionStorage.clear());

const ADMIN_STATE = {
  status: /** @type {const} */ ("authenticated"),
  accessToken: "admin-jwt",
  expiresAt: Date.now() + 900_000,
  user: {
    id: "aaaa4444-4444-4444-8444-444444444444",
    email: "admin@cinema.local",
    fullName: "Phạm Quản Trị",
    role: ROLES.ADMIN,
    cinemaClusterId: null,
  },
  lastReason: null,
  refreshBlocked: false,
};

function renderUsersRoute({ initialEntries, requestAuthorized }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const router = createMemoryRouter(createAppRoutes(), { initialEntries });
  const mockApi = {
    login: vi.fn(),
    register: vi.fn(),
    resendVerification: vi.fn(),
    verifyEmail: vi.fn(),
    refresh: vi.fn(),
    logout: vi.fn().mockResolvedValue(undefined),
    requestAuthorized,
  };

  const view = render(
    <QueryClientProvider client={queryClient}>
      <AuthSessionProvider
        initialState={ADMIN_STATE}
        authApi={mockApi}
        skipBootstrap={true}
      >
        <RouterProvider router={router} />
      </AuthSessionProvider>
    </QueryClientProvider>,
  );

  return { ...view, router, requestAuthorized };
}

describe("Admin user list", () => {
  it("shows filtered account results and links to detail and invite", async () => {
    const userId = "aaaa1111-1111-4111-8111-111111111111";
    const requestAuthorized = vi.fn(async (path) =>
      path.startsWith("/admin/users")
        ? {
            items: [
              {
                id: userId,
                fullName: "Nguyễn Văn An",
                email: "an@example.test",
                role: "staff",
                status: "pending",
                cinemaClusterId: null,
                emailVerified: false,
                invitation: null,
              },
            ],
            page: 1,
            pageSize: 20,
            totalItems: 1,
          }
        : { items: [], page: 1, pageSize: 100, totalItems: 0 },
    );
    renderUsersRoute({ initialEntries: ["/admin/users"], requestAuthorized });
    expect(
      await screen.findByRole("link", {
        name: "Phân quyền / Sửa Nguyễn Văn An",
      }),
    ).toHaveAttribute("href", `/admin/users/${userId}`);
    expect(screen.getByRole("link", { name: "Mời nhân viên" })).toHaveAttribute(
      "href",
      "/admin/users/new",
    );
  });

  it("preserves the URL cluster filter when cluster options load asynchronously", async () => {
    const clusterId = "cccc1111-1111-4111-8111-111111111111";
    const cluster = { id: clusterId, name: "Quận 1", status: "active" };
    let finishLoadingClusters = () => {};
    const clusters = new Promise((resolve) => {
      finishLoadingClusters = () => resolve({ items: [cluster], totalItems: 1 });
    });
    const requestAuthorized = vi.fn(async (path) =>
      path.startsWith("/admin/cinema-clusters")
        ? clusters
        : { items: [], page: 1, pageSize: 20, totalItems: 0 },
    );
    const { router } = renderUsersRoute({
      initialEntries: [`/admin/users?cinemaClusterId=${clusterId}`],
      requestAuthorized,
    });

    const filter = await screen.findByLabelText("Cụm rạp");
    expect(screen.queryByRole("option", { name: cluster.name })).toBeNull();
    finishLoadingClusters();
    await screen.findByRole("option", { name: cluster.name });
    expect(filter).toHaveValue(clusterId);

    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Tìm theo họ tên hoặc email"), "An");
    await user.click(screen.getByRole("button", { name: "Tìm" }));
    const params = new URLSearchParams(router.state.location.search);
    expect(params.get("q")).toBe("An");
    expect(params.get("cinemaClusterId")).toBe(clusterId);

    await user.selectOptions(screen.getByLabelText("Cụm rạp"), "");
    await user.click(screen.getByRole("button", { name: "Tìm" }));
    expect(
      new URLSearchParams(router.state.location.search).has("cinemaClusterId"),
    ).toBe(false);
  });

  it("shows an empty state when no accounts match", async () => {
    const requestAuthorized = vi
      .fn()
      .mockResolvedValue({ items: [], page: 1, pageSize: 20, totalItems: 0 });
    renderUsersRoute({ initialEntries: ["/admin/users"], requestAuthorized });
    expect(
      await screen.findByText("Không tìm thấy người dùng."),
    ).toBeInTheDocument();
  });

  it("shows loading and lets Admin retry a failed account read", async () => {
    /** @type {() => void} */
    let rejectFirstRead = () => {
      throw new Error("The first read was not initialized.");
    };
    const firstRead = new Promise((_resolve, reject) => {
      rejectFirstRead = () => reject(new Error("test read failure"));
    });
    const emptyPage = { items: [], page: 1, pageSize: 20, totalItems: 0 };
    const readUsers = vi
      .fn()
      .mockReturnValueOnce(firstRead)
      .mockResolvedValue(emptyPage);
    const requestAuthorized = vi.fn(async (path) =>
      path.startsWith("/admin/users") ? readUsers() : emptyPage,
    );

    renderUsersRoute({ initialEntries: ["/admin/users"], requestAuthorized });
    expect(await screen.findByText("Đang tải người dùng…")).toBeInTheDocument();
    await waitFor(() => expect(readUsers).toHaveBeenCalledTimes(1));

    await act(async () => {
      rejectFirstRead();
    });
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Không tải được danh sách.");
    expect(readUsers).toHaveBeenCalledTimes(1);

    await userEvent.click(
      within(alert).getByRole("button", { name: "Thử lại" }),
    );
    expect(
      await screen.findByText("Không tìm thấy người dùng."),
    ).toBeInTheDocument();
    expect(readUsers).toHaveBeenCalledTimes(2);
  });
});

describe("Admin invitation and account editor", () => {
  const id = "aaaa1111-1111-4111-8111-111111111111";
  const cluster = "cccc1111-1111-4111-8111-111111111111";
  const account = {
    id,
    fullName: "Nguyễn Văn An",
    email: "an@example.test",
    role: "staff",
    status: "pending",
    cinemaClusterId: cluster,
    emailVerified: false,
    invitation: null,
  };

  it("invites with one active cluster and keeps the returned pending account", async () => {
    const user = userEvent.setup();
    const requestAuthorized = vi.fn(async (path) =>
      path.startsWith("/admin/cinema-clusters")
        ? {
            items: [{ id: cluster, name: "Quận 1", status: "active" }],
            totalItems: 1,
          }
        : account,
    );
    renderUsersRoute({
      initialEntries: ["/admin/users/new"],
      requestAuthorized,
    });
    await user.type(
      await screen.findByLabelText("Họ và tên"),
      account.fullName,
    );
    await user.type(screen.getByLabelText("Email"), account.email);
    await screen.findByRole("option", { name: "Quận 1" });
    await user.selectOptions(screen.getByLabelText("Cụm rạp"), cluster);
    await user.click(screen.getByRole("button", { name: "Gửi lời mời" }));
    expect(
      await screen.findByText("Lời mời đã được tiếp nhận."),
    ).toBeInTheDocument();
    expect(requestAuthorized).toHaveBeenCalledWith(
      "/admin/users/invitations",
      expect.objectContaining({
        method: "POST",
        idempotencyKey: expect.any(String),
        body: {
          fullName: account.fullName,
          email: account.email,
          role: "staff",
          cinemaClusterId: cluster,
        },
      }),
      "admin-jwt",
    );
  });

  it("shows role and session consequences while editing a pending account", async () => {
    const requestAuthorized = vi.fn(async (path) =>
      path.startsWith("/admin/cinema-clusters")
        ? {
            items: [{ id: cluster, name: "Quận 1", status: "active" }],
            totalItems: 1,
          }
        : account,
    );
    renderUsersRoute({
      initialEntries: [`/admin/users/${id}`],
      requestAuthorized,
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("radio", { name: "Quản lý" }));
    expect(
      screen.getByText(/các phiên đăng nhập hiện tại sẽ kết thúc/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Gửi lại lời mời" }),
    ).toBeInTheDocument();
  });
  it("preserves an unsaved role change after resending a pending invitation", async () => {
    const requestAuthorized = vi.fn(async (path) =>
      path.startsWith("/admin/cinema-clusters")
        ? {
            items: [{ id: cluster, name: "Quận 1", status: "active" }],
            totalItems: 1,
          }
        : account,
    );
    renderUsersRoute({
      initialEntries: [`/admin/users/${id}`],
      requestAuthorized,
    });
    const user = userEvent.setup();
    const manager = await screen.findByRole("radio", { name: "Quản lý" });
    await user.click(manager);
    expect(manager).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Gửi lại lời mời" }));
    await screen.findByText("Yêu cầu gửi lại lời mời đã được tiếp nhận.");
    expect(manager).toBeChecked();
  });
});
