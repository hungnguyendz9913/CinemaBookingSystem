import { WorkspacePlaceholderPage } from "../../pages/workspace-placeholder-page.jsx";

export function AccountProfileRoute() {
  return (
    <WorkspacePlaceholderPage
      screenId="SCR-ACC-01"
      title="Hồ sơ cá nhân"
      description="Quản lý thông tin cá nhân và trạng thái xác thực email của bạn."
    />
  );
}

export function AccountBookingsRoute() {
  return (
    <WorkspacePlaceholderPage
      screenId="SCR-ACC-02"
      title="Lịch sử đặt vé"
      description="Danh sách các đơn đặt vé thuộc tài khoản khách hàng hiện tại."
    />
  );
}
