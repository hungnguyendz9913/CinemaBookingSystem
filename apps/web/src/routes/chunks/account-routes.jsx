import { AccountProfilePage } from "../../pages/account-profile-page.jsx";
import { WorkspacePlaceholderPage } from "../../pages/workspace-placeholder-page.jsx";

export function AccountProfileRoute() {
  return <AccountProfilePage />;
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
