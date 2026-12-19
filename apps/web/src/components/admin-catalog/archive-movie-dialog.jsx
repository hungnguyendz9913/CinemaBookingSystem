import { CATALOG_STATUSES } from "@cinema-booking-system/shared/contracts";
import { Button } from "../ui/button.jsx";
import { Dialog } from "../ui/dialog.jsx";

/**
 * Confirmation Dialog for movie archive/restore (`DEC-06`, `BR-106`, `COMMON-09`, `M-08`).
 * @param {{
 *   open: boolean,
 *   targetStatus: "active" | "archived",
 *   movieTitle: string,
 *   isPending?: boolean,
 *   onCancel: () => void,
 *   onConfirm: () => void,
 * }} props
 */
export function ArchiveMovieDialog({
  open,
  targetStatus,
  movieTitle,
  isPending = false,
  onCancel,
  onConfirm,
}) {
  const isArchiving = targetStatus === CATALOG_STATUSES.ARCHIVED;

  return (
    <Dialog
      open={open}
      onClose={onCancel}
      disableClose={isPending}
      title={
        isArchiving
          ? `Lưu trữ phim "${movieTitle}"?`
          : `Khôi phục phim "${movieTitle}"?`
      }
      description={
        isArchiving
          ? "Phim sẽ bị ẩn khỏi trang công khai và không thể xếp suất chiếu mới. Lịch sử các suất chiếu cũ vẫn được bảo toàn."
          : "Phim sẽ chuyển sang trạng thái Đang hoạt động và có thể sử dụng lại cho trang công khai cũng như suất chiếu mới."
      }
      footer={
        <>
          <Button
            type="button"
            variant="outline"
            disabled={isPending}
            onClick={onCancel}
          >
            Hủy
          </Button>
          <Button
            type="button"
            variant={isArchiving ? "destructive" : "primary"}
            loading={isPending}
            loadingLabel={isArchiving ? "Đang lưu trữ..." : "Đang khôi phục..."}
            onClick={onConfirm}
          >
            {isArchiving ? "Xác nhận lưu trữ" : "Xác nhận khôi phục"}
          </Button>
        </>
      }
    />
  );
}
