import { useQuery } from "@tanstack/react-query";
import { useAuthSession } from "../auth/auth-context.jsx";

export const userRoles = {
  customer: "Khách hàng",
  staff: "Nhân viên",
  manager: "Quản lý",
  admin: "Quản trị viên",
};

/** @param {boolean} [activeOnly] */
export function useAdminUserClusters(activeOnly = false) {
  const { authorizedRequest } = useAuthSession();
  return useQuery({
    queryKey: ["admin-users", "clusters", activeOnly],
    queryFn: async () => {
      const filter = activeOnly ? "&status=active" : "";
      const path = `/admin/cinema-clusters?pageSize=100${filter}`;
      const first = await authorizedRequest(path);
      const remaining = await Promise.all(
        Array.from(
          {
            length: Math.max(0, Math.ceil(first.totalItems / 100) - 1),
          },
          (_value, index) => authorizedRequest(`${path}&page=${index + 2}`),
        ),
      );
      return first.items.concat(remaining.flatMap((result) => result.items));
    },
  });
}
