import { useState } from "react";
import { Dialog } from "../../components/ui/dialog.jsx";
import { ChangePasswordForm } from "./change-password-form.jsx";

/**
 * Lazy-loaded modal dialog exposing authenticated password change (`CRD-01`, `BR-109`)
 * from signed-in `PublicShell` and `OpsAdminShell` headers/footers (`D-12`).
 *
 * @param {{
 *   open: boolean,
 *   onClose: () => void,
 * }} props
 */
export function ChangePasswordDialog({ open, onClose }) {
  const [submitting, setSubmitting] = useState(false);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      disableClose={submitting}
      title="Đổi mật khẩu"
      description="Sau khi cập nhật mật khẩu, tất cả phiên đăng nhập đang hoạt động sẽ kết thúc và bạn cần đăng nhập lại."
    >
      {open && (
        <ChangePasswordForm
          idPrefix="dialog-change-password"
          onCancel={onClose}
          onSuccess={onClose}
          onSubmittingChange={setSubmitting}
        />
      )}
    </Dialog>
  );
}
