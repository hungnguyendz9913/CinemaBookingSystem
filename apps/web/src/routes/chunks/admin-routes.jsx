import { WorkspacePlaceholderPage } from "../../pages/workspace-placeholder-page.jsx";

export function AdminCinemasRoute() {
  return (
    <WorkspacePlaceholderPage
      screenId="SCR-ADM-01"
      title="Quản lý cụm rạp"
      description="Cấu hình danh sách cụm rạp trên toàn hệ thống."
    />
  );
}

export function AdminGenresRoute() {
  return (
    <WorkspacePlaceholderPage
      screenId="SCR-ADM-06"
      title="Quản lý thể loại phim"
      description="Danh mục thể loại áp dụng cho kho phim."
    />
  );
}

export function AdminMoviesRoute() {
  return (
    <WorkspacePlaceholderPage
      screenId="SCR-ADM-07"
      title="Quản lý phim"
      description="Danh sách phim đang chiếu, sắp chiếu và lưu trữ."
    />
  );
}

export function AdminPricesRoute() {
  return (
    <WorkspacePlaceholderPage
      screenId="SCR-ADM-09"
      title="Quản lý bảng giá vé"
      description="Thiết lập đơn giá VND theo khung giờ và loại ghế."
    />
  );
}

export function AdminCombosRoute() {
  return (
    <WorkspacePlaceholderPage
      screenId="SCR-ADM-11"
      title="Quản lý combo bắp nước"
      description="Danh mục sản phẩm đồ ăn và thức uống đi kèm."
    />
  );
}

export function AdminUsersRoute() {
  return (
    <WorkspacePlaceholderPage
      screenId="SCR-ADM-13"
      title="Quản lý người dùng và vai trò"
      description="Mời Nhân viên/Quản lý và quản lý phân quyền theo cụm rạp."
    />
  );
}
