import { expect, test } from "@playwright/test";
import {
  DEMO_PASSWORD,
  expectNoHorizontalOverflow,
  signInViaUi,
} from "./helpers/auth-ui.js";

const CLOUDINARY_CLOUD_NAME =
  process.env.VITE_CLOUDINARY_CLOUD_NAME?.trim() ||
  process.env.CLOUDINARY_CLOUD_NAME?.trim() ||
  "local-dev-cinema";

test.describe("Admin Movie Catalog E2E Journeys (UC-17, SCR-ADM-06..08)", () => {
  test("1280px: Admin manages genres (case-insensitive 409) and movies (create, filter, edit, archive, restore)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    const uniqueId = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const genreName = `Cataloggenre ${uniqueId}`;
    const movieTitle = `E2E River ${uniqueId}`;
    const editedTitle = `E2E River Updated ${uniqueId}`;
    const validPosterUrl = `https://res.cloudinary.com/${CLOUDINARY_CLOUD_NAME}/image/upload/v1734567890/posters/e2e-${uniqueId}.svg`;
    await page.route(validPosterUrl, (route) =>
      route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="3"><rect width="2" height="3" fill="#345"/></svg>',
      }),
    );

    // 1. Admin sign-in -> navigate to SCR-ADM-06 (/admin/genres)
    await signInViaUi(page, {
      email: "admin@cinema.local",
      password: DEMO_PASSWORD,
    });
    await expect(page).toHaveURL(/\/admin\/cinemas$/);

    const adminSidebar = page.getByRole("navigation", {
      name: /điều hướng vận hành/i,
    });
    await adminSidebar.getByRole("link", { name: "Thể loại" }).click();
    await expect(page).toHaveURL(/\/admin\/genres$/);
    await expect(
      page.getByRole("heading", { name: /^thể loại phim$/i }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // 2. Create genre (BR-105, ADM-12) and verify zero Edit/Delete buttons
    const genreNameInput = page.getByLabel(/tên thể loại/i);
    await genreNameInput.fill(`  ${genreName}  `);
    await page.getByRole("button", { name: /thêm thể loại/i }).click();

    await expect(
      page.getByText(`Đã thêm thể loại "${genreName}"`),
    ).toBeVisible();
    await expect(
      page.getByRole("table").getByText(genreName, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /xóa thể loại|^xóa$/i }),
    ).toHaveCount(0);

    // Case-insensitive duplicate blocked with 409 CONFLICT (M-03)
    await genreNameInput.fill(genreName.toLowerCase());
    await page.getByRole("button", { name: /thêm thể loại/i }).click();
    await expect(
      page.getByText(/tên thể loại này đã tồn tại/i),
    ).toBeVisible();

    // Rename genre via EditGenreDialog (ADM-12B)
    const renamedGenre = `${genreName} edited`;
    await page
      .getByRole("button", { name: `Chỉnh sửa thể loại ${genreName}` })
      .click();
    const editDialog = page.getByRole("dialog");
    await expect(editDialog).toBeVisible();
    await editDialog.getByLabel(/tên thể loại/i).fill(renamedGenre);
    await editDialog.getByRole("button", { name: /lưu thay đổi/i }).click();
    await expect(
      page.getByText(`Đã cập nhật thể loại thành "${renamedGenre}"`),
    ).toBeVisible();
    await expect(
      page.getByRole("table").getByText(renamedGenre, { exact: true }),
    ).toBeVisible();

    // URL-synced genre search (ADM-11)
    await page.getByLabel(/tìm kiếm thể loại/i).fill(renamedGenre);
    await page.getByRole("button", { name: /^tìm kiếm$/i }).click();
    await expect(page).toHaveURL(/q=/);
    await expect(
      page.getByRole("table").getByText(renamedGenre, { exact: true }),
    ).toBeVisible();

    // 3. Navigate to SCR-ADM-07 (/admin/movies) -> verify M-09 copy & no Delete button
    await adminSidebar.getByRole("link", { name: "Phim" }).click();
    await expect(page).toHaveURL(/\/admin\/movies$/);
    await expect(
      page.getByText(
        /danh sách phim đang hoạt động và đã lưu trữ trong kho phim/i,
      ),
    ).toBeVisible();
    await expect(page.getByText(/đang chiếu, sắp chiếu/i)).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /xóa phim/i }),
    ).toHaveCount(0);
    await expectNoHorizontalOverflow(page);

    // 4. Create movie at SCR-ADM-08 (/admin/movies/new) with M-04/M-05/M-07 validation
    await page.getByRole("link", { name: /^thêm phim$/i }).click();
    await expect(page).toHaveURL(/\/admin\/movies\/new$/);
    await expect(page.getByText(/br-107/i)).toHaveCount(0);
    await expectNoHorizontalOverflow(page);

    await page.getByLabel(/tên phim/i).fill(movieTitle);
    await page.getByLabel(/mô tả phim/i).fill("Hành trình kiểm thử E2E danh mục phim.");
    await page.getByLabel(/thời lượng/i).fill("118");

    await page.getByPlaceholder(/lọc nhanh thể loại/i).fill(renamedGenre);
    const createdGenreCheckbox = page.getByRole("checkbox", {
      name: renamedGenre,
    });
    await expect(createdGenreCheckbox).toBeVisible();
    await createdGenreCheckbox.check();
    await expect(page.getByText(/đã chọn:\s*1/i)).toBeVisible();

    await page
      .getByRole("button", { name: /nhập url poster thủ công/i })
      .click();
    await page.getByLabel(/url poster cloudinary/i).fill(validPosterUrl);
    const poster = page.getByRole("img", { name: `Poster phim ${movieTitle}` });
    await expect(poster).toBeVisible();
    await expect(poster).toHaveJSProperty("naturalWidth", 2);

    await page.getByRole("button", { name: /tạo phim/i }).click();
    await expect(page).toHaveURL(
      /\/admin\/movies\/[0-9a-f-]{36}\/edit$/,
    );

    // 5. Verify M-05 prefill on edit screen and update movie (ADM-16)
    await page.getByPlaceholder(/lọc nhanh thể loại/i).fill(renamedGenre);
    await expect(
      page.getByRole("checkbox", { name: renamedGenre }),
    ).toBeChecked();

    await page.getByLabel(/tên phim/i).fill(editedTitle);
    await page.getByRole("button", { name: /lưu thay đổi/i }).click();
    await expect(
      page.getByRole("heading", { name: `Chỉnh sửa: ${editedTitle}` }),
    ).toBeVisible();

    // 6. Archive movie via DEC-06 dialog (M-08) -> badge updates to Đã lưu trữ
    await page.getByRole("button", { name: /lưu trữ phim/i }).click();
    const archiveDialog = page.getByRole("dialog");
    await expect(archiveDialog).toBeVisible();
    await archiveDialog
      .getByRole("button", { name: /xác nhận lưu trữ/i })
      .click();
    await expect(page.getByText("Đã lưu trữ", { exact: true })).toBeVisible();

    // 7. Return to list -> filter by status=archived & q=editedTitle (M-08, ADM-13)
    await page.getByRole("button", { name: /quay lại danh sách/i }).click();
    await expect(page).toHaveURL(/\/admin\/movies$/);

    await page.getByLabel(/trạng thái/i).selectOption("archived");
    await page.getByLabel(/tìm theo tên phim/i).fill(editedTitle);
    await page.getByRole("button", { name: /^tìm kiếm$/i }).click();
    await expect(page).toHaveURL(/status=archived/);

    const moviesTable = page.getByRole("table");
    const editedRow = moviesTable.locator("tbody tr", { hasText: editedTitle });
    await expect(editedRow).toBeVisible();
    await expect(
      editedRow.getByText("Đã lưu trữ", { exact: true }),
    ).toBeVisible();

    // 8. Re-open movie -> restore back to active
    await editedRow.getByRole("link", { name: /chỉnh sửa/i }).click();
    await expect(page).toHaveURL(/\/admin\/movies\/[0-9a-f-]{36}\/edit$/);

    await page.getByRole("button", { name: /khôi phục phim/i }).click();
    const restoreDialog = page.getByRole("dialog");
    await expect(restoreDialog).toBeVisible();
    await restoreDialog
      .getByRole("button", { name: /xác nhận khôi phục/i })
      .click();
    await expect(
      page.getByText("Đang hoạt động", { exact: true }),
    ).toBeVisible();
  });

  test("768px Tablet: Admin catalog layouts have zero horizontal overflow and Customer access to /admin/movies is blocked (/forbidden)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 768, height: 1024 });

    // Admin views /admin/movies & /admin/genres at 768px tablet breakpoint
    await signInViaUi(page, {
      email: "admin@cinema.local",
      password: DEMO_PASSWORD,
    });
    await expect(page).toHaveURL(/\/admin\/cinemas$/);

    await page.goto("/admin/movies");
    await expect(
      page.getByRole("heading", { name: /quản lý phim/i }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);

    const opsMenuBtn = page.getByRole("button", { name: /mở menu vận hành/i });
    await opsMenuBtn.click();
    const opsDrawer = page.getByRole("dialog", { name: /menu vận hành/i });
    await opsDrawer.getByRole("link", { name: "Thể loại" }).click();
    await expect(page).toHaveURL(/\/admin\/genres$/);
    await expectNoHorizontalOverflow(page);

    await opsMenuBtn.click();
    await opsDrawer.getByRole("button", { name: "Đăng xuất" }).click();
    await expect(page).toHaveURL(/\/sign-in$/);

    // Customer visiting /admin/movies is redirected cleanly to /forbidden (SEC-03, UF-11)
    await signInViaUi(page, {
      email: "customer@cinema.local",
      password: DEMO_PASSWORD,
    });
    await expect(page).toHaveURL(/\/$/);

    await page.goto("/admin/movies");
    await expect(page).toHaveURL(/\/forbidden$/);
    await expect(
      page.getByRole("heading", { name: /không có quyền truy cập/i }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("1280px: Admin uploads movie poster directly on SCR-ADM-08 create & edit via ADM-16B signed flow and Customer gets 403 (#83)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    const uniqueId = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const movieTitle = `E2E Poster Upload ${uniqueId}`;
    const uploadedPoster1 = `https://res.cloudinary.com/${CLOUDINARY_CLOUD_NAME}/image/upload/v1734567901/cinema/posters/e2e-create-${uniqueId}.png`;
    const uploadedPoster2 = `https://res.cloudinary.com/${CLOUDINARY_CLOUD_NAME}/image/upload/v1734567902/cinema/posters/e2e-edit-${uniqueId}.webp`;

    let uploadCallCount = 0;
    /** @type {string[]} */
    const capturedBodies = [];

    await page.route(
      `https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/image/upload`,
      async (route) => {
        uploadCallCount += 1;
        capturedBodies.push(route.request().postData() ?? "");
        const secureUrl =
          uploadCallCount === 1 ? uploadedPoster1 : uploadedPoster2;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            secure_url: secureUrl,
            width: 800,
            height: 1200,
          }),
        });
      },
    );

    for (const posterUrl of [uploadedPoster1, uploadedPoster2]) {
      await page.route(posterUrl, (route) =>
        route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1200"><rect width="800" height="1200" fill="#1e3a5f"/></svg>',
        }),
      );
    }

    await signInViaUi(page, {
      email: "admin@cinema.local",
      password: DEMO_PASSWORD,
    });
    await expect(page).toHaveURL(/\/admin\/cinemas$/);

    await page.goto("/admin/movies/new");
    await expect(
      page.getByRole("heading", { name: /thêm phim mới/i }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.getByLabel(/tên phim/i).fill(movieTitle);
    await page
      .getByLabel(/mô tả phim/i)
      .fill("Kiểm thử E2E tải poster trực tiếp qua chữ ký Cloudinary.");
    await page.getByLabel(/thời lượng/i).fill("115");

    // 1. Invalid file rejected locally without calling Cloudinary
    const fileInput = page.getByLabel(/chọn tệp ảnh poster/i);
    await fileInput.setInputFiles({
      name: "invalid.gif",
      mimeType: "image/gif",
      buffer: Buffer.from("GIF89a"),
    });
    await expect(
      page.getByText(/định dạng tệp không hợp lệ/i),
    ).toBeVisible();
    expect(uploadCallCount).toBe(0);

    // 2. Valid PNG upload on create screen -> real ADM-16B signature -> Cloudinary -> preview -> save
    await fileInput.setInputFiles({
      name: "poster-create.png",
      mimeType: "image/png",
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    });

    const previewImg = page.getByRole("img", {
      name: `Poster phim ${movieTitle}`,
    });
    await expect(previewImg).toBeVisible();
    await expect(previewImg).toHaveAttribute("src", uploadedPoster1);
    await expect(previewImg).toHaveJSProperty("naturalWidth", 800);

    expect(capturedBodies[0]).toContain("cinema_posters");
    expect(capturedBodies[0]).toContain("cinema/posters");
    expect(capturedBodies[0]).toContain("jpg,png,webp");

    await page.getByRole("button", { name: /tạo phim/i }).click();
    await expect(page).toHaveURL(/\/admin\/movies\/[0-9a-f-]{36}\/edit$/);
    await expect(previewImg).toHaveAttribute("src", uploadedPoster1);

    // 3. Edit screen: upload replacement WebP poster and save
    await page.getByLabel(/chọn tệp ảnh poster/i).setInputFiles({
      name: "poster-edit.webp",
      mimeType: "image/webp",
      buffer: Buffer.from("RIFF\x00\x00\x00\x00WEBP"),
    });
    await expect(previewImg).toHaveAttribute("src", uploadedPoster2);

    await page.getByRole("button", { name: /lưu thay đổi/i }).click();
    await expect(
      page.getByText(`Đã cập nhật thông tin phim "${movieTitle}"`),
    ).toBeVisible();
    await page.reload();
    await expect(previewImg).toHaveAttribute("src", uploadedPoster2);

    // 4. Sign out and verify Customer calling ADM-16B directly is rejected with 403
    await page
      .locator("aside")
      .getByRole("button", { name: "Đăng xuất" })
      .click();
    await expect(page).toHaveURL(/\/sign-in$/);

    await signInViaUi(page, {
      email: "customer@cinema.local",
      password: DEMO_PASSWORD,
    });
    await expect(page).toHaveURL(/\/$/);

    const customerSigStatus = await page.evaluate(async () => {
      const refreshRes = await fetch("/api/v1/auth/refresh", {
        method: "POST",
        credentials: "include",
      });
      const refreshData = await refreshRes.json();
      const sigRes = await fetch(
        "/api/v1/admin/movies/poster-upload-signature",
        {
          method: "POST",
          headers: { Authorization: `Bearer ${refreshData.accessToken}` },
        },
      );
      return sigRes.status;
    });
    expect(customerSigStatus).toBe(403);
  });
});
