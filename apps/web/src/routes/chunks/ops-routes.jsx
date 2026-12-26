import { CheckInPage } from "../../features/check-in/check-in-page.jsx";
import { WorkspacePlaceholderPage } from "../../pages/workspace-placeholder-page.jsx";

export function OpsCheckInRoute() {
  return <CheckInPage />;
}

export function OpsReportsRoute() {
  return (
    <WorkspacePlaceholderPage
      screenId="SCR-OPS-07"
      title="Báo cáo doanh thu & tỷ lệ lấp đầy"
      description="Thống kê doanh thu VND, vé bán ròng và tỷ lệ lấp đầy theo ngày chiếu."
    />
  );
}
