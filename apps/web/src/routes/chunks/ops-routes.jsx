import { WorkspacePlaceholderPage } from "../../pages/workspace-placeholder-page.jsx";

export function OpsShowtimesRoute() {
  return (
    <WorkspacePlaceholderPage
      screenId="SCR-OPS-01"
      title="Quản lý suất chiếu"
      description="Danh sách suất chiếu trong phạm vi cụm rạp được phân quyền."
    />
  );
}

export function OpsCheckInRoute() {
  return (
    <WorkspacePlaceholderPage
      screenId="SCR-OPS-04"
      title="Soát vé & danh sách khán giả"
      description="Chỉ Nhân viên và Quản lý thuộc cụm rạp được phép soát vé QR."
    />
  );
}

export function OpsBookingsRoute() {
  return (
    <WorkspacePlaceholderPage
      screenId="SCR-OPS-05"
      title="Danh sách đặt chỗ vận hành"
      description="Quản lý và theo dõi đặt chỗ theo phạm vi được cấp quyền."
    />
  );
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
