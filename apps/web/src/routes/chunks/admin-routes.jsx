import { AdminGenresPage } from "../../pages/admin/genres-page.jsx";
import { AdminMovieEditorPage } from "../../pages/admin/movie-editor-page.jsx";
import { AdminMoviesPage } from "../../pages/admin/movies-page.jsx";
import { WorkspacePlaceholderPage } from "../../pages/workspace-placeholder-page.jsx";

export function AdminGenresRoute() {
  return <AdminGenresPage />;
}

export function AdminMoviesRoute() {
  return <AdminMoviesPage />;
}

export function AdminMovieNewRoute() {
  return <AdminMovieEditorPage mode="create" />;
}

export function AdminMovieEditRoute() {
  return <AdminMovieEditorPage mode="edit" />;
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
