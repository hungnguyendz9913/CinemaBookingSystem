import { expect, test } from "@playwright/test";
import {
  DEMO_PASSWORD,
  expectNoHorizontalOverflow,
  signInViaUi,
} from "./helpers/auth-ui.js";

test.describe("Admin Pricing & Concession Combo E2E (UC-01, UC-18, FR-13)", () => {
  for (const { kind, resource, label, button, fault } of [
    {
      kind: "prices",
      resource: "price-tables",
      label: /tên bảng giá/i,
      button: /lưu bảng giá/i,
      fault: "HTTP 500",
    },
    {
      kind: "combos",
      resource: "concession-combos",
      label: /tên combo/i,
      button: /lưu combo/i,
      fault: "truncated 201",
    },
  ]) {
    test(`COMMON-13 reconciles a committed ${kind} after ${fault} and reload with one POST`, async ({
      page,
    }) => {
      await signInViaUi(page, {
        email: "admin@cinema.local",
        password: DEMO_PASSWORD,
      });
      await expect(page).toHaveURL(/\/admin\/cinemas/);
      await page.goto(`/admin/${kind}/new`);
      const name = `E2E recovery ${Date.now()}`;
      let posts = 0;
      let savedId = "";
      await page.route(`**/api/v1/admin/${resource}`, async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        posts++;
        if (posts > 1) return route.continue();
        const response = await route.fetch();
        expect(response.status()).toBe(201);
        savedId = (await response.json()).id;
        if (fault === "truncated 201") {
          await route.fulfill({
            status: 201,
            contentType: "application/json",
            body: '{"id":',
          });
          return;
        }
        await route.fulfill({
          status: 500,
          json: { code: "INTERNAL_ERROR", message: "Lost response" },
        });
      });
      await page.getByLabel(label).fill(name);
      const save = page.getByRole("button", { name: button });
      await save.dblclick();
      await expect(
        page.getByText(/chưa xác định được kết quả lưu/i),
      ).toBeVisible();
      await expect(save).toBeDisabled();
      await expect(page.getByLabel(label)).not.toBeEditable();
      page.once("dialog", (dialog) => dialog.accept());
      await page.reload();
      // The first verification can race a commit and return no visible rows.
      await page.route(
        `**/api/v1/admin/${resource}?*`,
        (route) =>
          route.fulfill({
            json: {
              items: [],
              page: 1,
              pageSize: 100,
              totalItems: 0,
              resolution: null,
            },
          }),
        { times: 1 },
      );
      await expect(save).toBeDisabled();
      await expect(page.getByLabel(label)).toHaveValue(name);
      await page
        .getByRole("button", { name: /kiểm tra trạng thái trên máy chủ/i })
        .click();
      await expect(page.getByText(/chưa tìm thấy/i)).toBeVisible();
      await expect(save).toBeDisabled();
      await page
        .getByRole("button", { name: /kiểm tra trạng thái trên máy chủ/i })
        .click();
      const match = page.getByRole("link", { name: /mở bản ghi đã tồn tại/i });
      if (!savedId)
        throw new Error("Missing ID in the committed POST response");
      await expect(match).toHaveAttribute(
        "href",
        `/admin/${kind}/${savedId}/edit`,
      );
      await expect(save).toBeDisabled();
      await page.reload();
      await expect(page.getByLabel(label)).toHaveValue(name);
      await expect(save).toBeDisabled();
      await page
        .getByRole("button", { name: /tạo (bảng giá|combo) khác/i })
        .click();
      await expect(page.getByLabel(label)).toHaveValue("");
      await page.getByLabel(label).fill(name);
      await save.click();
      await expect(save).toBeDisabled();
      expect(posts).toBe(1);
      await page
        .getByRole("button", { name: /tạo (bảng giá|combo) khác/i })
        .click();
      await page.getByLabel(label).fill(name + " other");
      await save.click();
      await expect(page).toHaveURL(
        new RegExp("/admin/" + kind + "/[^/]+/edit"),
      );
      expect(posts).toBe(2);
      await page.goto(`/admin/${kind}/${savedId.toUpperCase()}/edit`);
      await expect(page.getByLabel(label)).toHaveValue(name);
      await expect(page.getByLabel(label)).toBeEditable();
      await page.goto(`/admin/${kind}/new`);
      await expect(page.getByLabel(label)).toHaveValue(name);
      await expect(page.getByLabel(label)).not.toBeEditable();
      await expect(save).toBeDisabled();

      // Simulate an older open tab alongside an unrelated, newer pending create.
      const newer = name + " another";
      const key = await page.evaluate(
        ({ name, newer }) => {
          const key = Object.keys(localStorage).find(
            (item) =>
              item.startsWith("pricing:pending-") &&
              localStorage.getItem(item)?.includes(name),
          );
          if (!key) throw new Error("Missing unresolved create");
          const [original] = JSON.parse(localStorage.getItem(key));
          sessionStorage.setItem(key, JSON.stringify(original));
          localStorage.setItem(
            key,
            JSON.stringify([{ ...original, name: newer }]),
          );
          return key;
        },
        { name, newer },
      );
      await page.reload();
      await expect(page.getByLabel(label)).toHaveValue(newer);
      await expect
        .poll(() => page.evaluate((key) => sessionStorage.getItem(key), key))
        .toBeNull();
      await page.reload();
      await page
        .getByRole("button", { name: /tạo (bảng giá|combo) khác/i })
        .click();
      await page.getByLabel(label).fill(name);
      await save.click();
      await expect(
        page.getByText(/chưa xác định được kết quả lưu/i),
      ).toBeVisible();
      expect(posts).toBe(2);
    });
  }

  test("SCR-ADM-12 reconciles another tab's lost price PATCH without losing this tab's draft", async ({
    page,
    context,
  }) => {
    await signInViaUi(page, {
      email: "admin@cinema.local",
      password: DEMO_PASSWORD,
    });
    await expect(page).toHaveURL(/\/admin\/cinemas/);
    await page.goto("/admin/combos/new");
    const original = "Two tabs " + Date.now();
    await page.getByLabel(/tên combo/i).fill(original);
    await page.getByLabel(/đơn giá/i).fill("70000");
    await page.getByRole("button", { name: /lưu combo/i }).click();
    await expect(page).toHaveURL(/\/admin\/combos\/[^/]+\/edit$/);

    const peer = await context.newPage();
    await peer.goto(page.url());
    const draft = peer.getByLabel(/tên combo/i);
    await expect(draft).toHaveValue(original);
    await draft.fill(original + " draft");
    await page.route("**/api/v1/admin/concession-combos/*", async (route) => {
      if (route.request().method() !== "PATCH") return route.continue();
      const result = await route.fetch();
      expect(result.status()).toBe(200);
      expect(await result.json()).toMatchObject({ unitPriceVnd: 85000 });
      await route.fulfill({
        status: 500,
        json: { code: "INTERNAL_ERROR", message: "Lost response" },
      });
    });
    await page.getByLabel(/đơn giá/i).fill("85000");
    await page.getByRole("button", { name: /lưu combo/i }).click();
    await expect(page.getByText(/chưa xác định được kết quả lưu/i)).toBeVisible();

    const writes = [];
    peer.on("request", (request) => {
      if (request.method() === "PATCH") writes.push(request.postDataJSON());
    });
    const save = peer.getByRole("button", { name: /lưu combo/i });
    await save.click();
    await peer.getByRole("button", { name: /kiểm tra trạng thái trên máy chủ/i }).click();
    await expect(peer.getByText(/các thay đổi chưa lưu vẫn được giữ/i)).toBeVisible();
    await expect(draft).toHaveValue(original + " draft");
    await expect(peer.getByLabel(/đơn giá/i)).toHaveValue("85000");
    expect(writes).toHaveLength(0);
    await save.click();
    await expect(peer.getByText(/đã cập nhật combo/i)).toBeVisible();
    expect(writes).toEqual([{ name: original + " draft" }]);
    await peer.reload();
    await expect(draft).toHaveValue(original + " draft");
    await expect(peer.getByLabel(/đơn giá/i)).toHaveValue("85000");
  });

  test("SCR-ADM-12 keeps drafts across lost archive and restore responses until explicit save", async ({
    page,
  }) => {
    await signInViaUi(page, {
      email: "admin@cinema.local",
      password: DEMO_PASSWORD,
    });
    await expect(page).toHaveURL(/\/admin\/cinemas/);
    await page.goto("/admin/combos/new");
    const original = "Recovery " + Date.now();
    const label = page.getByLabel(/tên combo/i);
    const description = page.getByLabel(/mô tả thành phần/i);
    const save = page.getByRole("button", { name: /lưu combo/i });
    await label.fill(original);
    await save.click();
    await expect(page).toHaveURL(/\/admin\/combos\/[^/]+\/edit$/);
    const draft = original + " draft";
    await label.fill(draft);
    await description.fill("Một bắp và hai nước");
    const writes = [];
    await page.route("**/api/v1/admin/concession-combos/*", async (route) => {
      if (route.request().method() !== "PATCH") return route.continue();
      const body = route.request().postDataJSON();
      writes.push(body);
      if (!body.status) return route.continue();
      const result = await route.fetch();
      expect(result.status()).toBe(200);
      expect(await result.json()).toMatchObject({
        name: original,
        status: body.status,
      });
      await route.fulfill({
        status: 500,
        json: { code: "INTERNAL_ERROR", message: "Lost response" },
      });
    });
    for (const status of ["archived", "active"]) {
      const archive = status === "archived";
      await page
        .getByRole("button", {
          name: archive ? /lưu trữ combo/i : /khôi phục combo/i,
        })
        .click();
      if (archive)
        await page
          .getByRole("dialog")
          .getByRole("button", { name: /xác nhận lưu trữ/i })
          .click();
      await expect(save).toBeDisabled();
      await page
        .getByRole("button", { name: /kiểm tra danh sách trước khi gửi lại/i })
        .click();
      const discard = page.getByRole("dialog");
      await expect(discard).toContainText(/thay đổi chưa lưu/i);
      await discard
        .getByRole("button", { name: /tiếp tục chỉnh sửa/i })
        .click();
      await expect(label).toHaveValue(draft);
      await expect(description).toHaveValue("Một bắp và hai nước");
      await page
        .getByRole("button", { name: /kiểm tra trạng thái trên máy chủ/i })
        .click();
      await expect(
        page.getByText(/các thay đổi chưa lưu vẫn được giữ/i),
      ).toBeVisible();
      await expect(label).toHaveValue(draft);
      await expect(description).toHaveValue("Một bắp và hai nước");
      await expect(save).toBeEnabled();
      await expectNoHorizontalOverflow(page);
    }
    expect(writes).toEqual([{ status: "archived" }, { status: "active" }]);
    await page.getByRole("button", { name: /^hủy$/i }).click();
    await page.getByRole("button", { name: /tiếp tục chỉnh sửa/i }).click();
    await save.click();
    await expect(page.getByText(/đã cập nhật combo/i)).toBeVisible();
    expect(writes).toHaveLength(3);
    await page.reload();
    await expect(label).toHaveValue(draft);
    await expect(description).toHaveValue("Một bắp và hai nước");
  });

  test("Admin manages ticket price tables (create, post-create edit without duplicate POST, overlap warning, priority resolution) and concession combos (create, archive, restore) at 1280px, 768px & 360px", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const priceAName = `E2E Bảng giá A ${suffix}`;
    const priceBName = `E2E Bảng giá B ${suffix}`;
    const comboName = `E2E Combo ${suffix}`;

    // 1. Sign in as seeded Admin
    await signInViaUi(page, {
      email: "admin@cinema.local",
      password: DEMO_PASSWORD,
    });
    await expect(page).toHaveURL(/\/admin\/cinemas/);

    // 2. Navigate to SCR-ADM-09 (/admin/prices) via Admin sidebar
    const sidebar = page.getByRole("navigation", {
      name: /điều hướng vận hành/i,
    });
    await sidebar.getByRole("link", { name: "Bảng giá" }).click();
    await expect(page).toHaveURL(/\/admin\/prices$/);
    await expect(
      page.getByRole("heading", { name: /cấu hình bảng giá vé/i }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // 3. Create first price table (SCR-ADM-10) -> verify live ADM-01 (#32) cluster dropdown & redirect to /:id/edit
    await page.getByRole("link", { name: /^tạo bảng giá$/i }).click();
    await expect(page).toHaveURL(/\/admin\/prices\/new$/);
    const clusterSelect = page.getByLabel(/cụm rạp áp dụng/i);
    await expect(clusterSelect).toHaveJSProperty("tagName", "SELECT");
    await expect(clusterSelect.locator("option").nth(1)).toBeAttached();

    await page.getByLabel(/tên bảng giá/i).fill(priceAName);
    await page.getByLabel(/độ ưu tiên/i).fill("77");
    await page.getByLabel(/định dạng chiếu/i).selectOption("2d");
    await page.getByLabel(/loại ngày/i).selectOption("weekend");
    await page.getByLabel(/khung giờ chiếu/i).selectOption("evening");
    await page.getByLabel(/giá ghế thường/i).fill("92000");
    await page.getByLabel(/giá ghế vip/i).fill("125000");
    await page.getByLabel(/giá ghế đôi/i).fill("195000");
    await page.getByRole("button", { name: /lưu bảng giá/i }).click();
    await expect(page).toHaveURL(/\/admin\/prices\/[^/]+\/edit$/);
    await expect(page.getByText(/đã tạo bảng giá mới/i)).toBeVisible();

    // 4. Create second overlapping equal-priority table -> OPERATIONS-03 warning shown
    await page.goto("/admin/prices/new");
    await page.getByLabel(/tên bảng giá/i).fill(priceBName);
    await page.getByLabel(/độ ưu tiên/i).fill("77");
    await page.getByLabel(/định dạng chiếu/i).selectOption("2d");
    await page.getByLabel(/loại ngày/i).selectOption("weekend");
    await page.getByLabel(/giá ghế thường/i).fill("88000");
    await page.getByLabel(/giá ghế vip/i).fill("118000");
    await page.getByLabel(/giá ghế đôi/i).fill("188000");
    await page.getByRole("button", { name: /lưu bảng giá/i }).click();
    await expect(page).toHaveURL(/\/admin\/prices\/[^/]+\/edit$/);

    await expect(
      page.getByText(/cảnh báo trùng tiêu chí cùng độ ưu tiên/i),
    ).toBeVisible();

    // R2. The previous entry was created by a successful save.
    const createdUrl = page.url();
    await page.getByRole("link", { name: /xem bảng giá xung đột #1/i }).click();
    const editorName = page.getByLabel(/tên bảng giá/i);
    await expect(editorName).toHaveValue(priceAName);
    await editorName.fill("Chưa lưu");
    await expect(editorName).toHaveValue("Chưa lưu");
    await page.goBack();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.getByRole("button", { name: /tiếp tục chỉnh sửa/i }).click();
    await expect(page.getByLabel(/tên bảng giá/i)).toHaveValue("Chưa lưu");
    await page.goBack();
    await page.getByRole("button", { name: /rời khỏi trang/i }).click();
    await expect(page).toHaveURL(createdUrl);

    // 5. Return to SCR-ADM-09, search & confirm conflict badge, then edit priority to resolve
    await page.getByRole("link", { name: /quay lại danh sách/i }).click();
    await page.getByLabel(/tìm theo tên bảng giá/i).fill(priceBName);
    await page.getByRole("button", { name: /^tìm$/i }).click();

    await expect(page).toHaveURL(/\/admin\/prices\?q=/);
    await expect(page.getByText(priceAName)).toHaveCount(0);
    await expect(page.getByText(priceBName)).toBeVisible();
    await expect(page.getByText(/xung đột \(1\)/i)).toBeVisible();

    // Verify tablet 768px on SCR-ADM-09: Xung đột badge and Sửa button MUST BOTH be fully visible without overlap!
    await page.setViewportSize({ width: 768, height: 1024 });
    await expectNoHorizontalOverflow(page);
    const tabletTableRegion = page.getByRole("region", {
      name: /danh sách bảng giá vé/i,
    });
    const tabletRegionBox = await tabletTableRegion.boundingBox();
    const tabletTableBox = await tabletTableRegion.locator("table").boundingBox();
    const tabletConflictBadgeBox = await page
      .getByText(/xung đột \(1\)/i)
      .first()
      .boundingBox();
    const tabletEditLinkBox = await page
      .getByRole("link", { name: /^sửa$/i })
      .first()
      .boundingBox();
    expect(tabletRegionBox).not.toBeNull();
    expect(tabletTableBox).not.toBeNull();
    expect(tabletConflictBadgeBox).not.toBeNull();
    expect(tabletEditLinkBox).not.toBeNull();
    expect(tabletTableBox?.width ?? 9999).toBeLessThanOrEqual(
      (tabletRegionBox?.width ?? 0) + 1,
    );
    expect(
      (tabletConflictBadgeBox?.x ?? 0) + (tabletConflictBadgeBox?.width ?? 0),
    ).toBeLessThanOrEqual(tabletEditLinkBox?.x ?? 0);
    expect(
      (tabletEditLinkBox?.x ?? 0) + (tabletEditLinkBox?.width ?? 0),
    ).toBeLessThanOrEqual(768);
    await page.setViewportSize({ width: 1280, height: 800 });

    await page.getByRole("link", { name: /^sửa$/i }).first().click();
    await expect(page).toHaveURL(/\/admin\/prices\/[^/]+\/edit$/);
    await expect(page.getByLabel(/tên bảng giá/i)).toHaveValue(priceBName);

    await page.getByLabel(/độ ưu tiên/i).fill("88");
    await page.getByRole("button", { name: /lưu bảng giá/i }).click();
    await expect(page.getByText(/đã cập nhật bảng giá/i)).toBeVisible();
    await expect(
      page.getByText(/cảnh báo trùng tiêu chí cùng độ ưu tiên/i),
    ).toHaveCount(0);

    // Returning preserves search filter query on SCR-ADM-09
    await page.getByRole("link", { name: /quay lại danh sách/i }).click();
    await expect(page).toHaveURL(/\/admin\/prices\?q=/);

    // 6. Tablet 768px check on SCR-ADM-11 (/admin/combos) & SCR-ADM-12:
    // List -> Create -> Verify created -> Edit -> Archive (confirm) -> Return to list -> Filter archived -> Edit -> Restore -> Verify active
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto("/admin/combos");
    await expect(
      page.getByRole("heading", { name: /quản lý combo bắp nước/i }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: /lưu trữ|khôi phục/i })).toHaveCount(0);
    await expectNoHorizontalOverflow(page);

    await page.getByRole("link", { name: /^tạo combo$/i }).click();
    await expect(page).toHaveURL(/\/admin\/combos\/new$/);
    await expect(page.getByRole("button", { name: /lưu trữ combo|khôi phục combo/i })).toHaveCount(0);
    await expect(page.getByText(/không quản lý tồn kho/i)).toHaveCount(0);
    await expect(page.getByText(/để trống để xóa mô tả/i)).toHaveCount(0);

    await page.getByLabel(/tên combo/i).fill(comboName);
    await page.getByLabel(/đơn giá \(vnd\)/i).fill("89000");
    await page.getByLabel(/mô tả thành phần/i).fill("1 Bắp caramel + 2 Nước");
    await page.getByRole("button", { name: /lưu combo/i }).click();
    await expect(page).toHaveURL(/\/admin\/combos\/[^/]+\/edit$/);
    await expect(page.getByText(/đã tạo combo mới/i)).toBeVisible();
    await expect(page.getByText(/để trống để xóa mô tả/i)).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // Update price right after create and reload -> must show refreshed 99000 (not stale 89000, COMMON-08)
    await page.getByLabel(/đơn giá \(vnd\)/i).fill("99000");
    await page.getByRole("button", { name: /lưu combo/i }).click();
    await expect(page.getByText(/đã cập nhật combo/i)).toBeVisible();
    await page.reload();
    await expect(page.getByLabel(/đơn giá \(vnd\)/i)).toHaveValue("99000");

    // Verify created combo appears on SCR-ADM-11 (Sửa only, no inline archive/restore)
    await page.getByRole("link", { name: /quay lại danh sách/i }).click();
    await page.getByLabel(/tìm kiếm combo/i).fill(comboName);
    await page.getByRole("button", { name: /^tìm$/i }).click();
    await expect(page).toHaveURL(/\/admin\/combos\?q=/);
    await expect(page.getByRole("row")).toHaveCount(2);
    await expect(page.getByText(comboName)).toBeVisible();
    await expect(page.getByRole("button", { name: /lưu trữ|khôi phục/i })).toHaveCount(0);

    const tabletComboTable = page.getByRole("table");
    const tabletComboStatusBox = await tabletComboTable
      .getByText(/^đang áp dụng$/i)
      .first()
      .boundingBox();
    const tabletComboEditBox = await tabletComboTable
      .getByRole("link", { name: /^sửa$/i })
      .first()
      .boundingBox();
    expect(tabletComboStatusBox).not.toBeNull();
    expect(tabletComboEditBox).not.toBeNull();
    expect(
      (tabletComboStatusBox?.x ?? 0) + (tabletComboStatusBox?.width ?? 0),
    ).toBeLessThanOrEqual(tabletComboEditBox?.x ?? 0);

    // Open SCR-ADM-12 edit -> Archive via ConfirmDialog -> Return to list -> Filter archived -> Edit -> Restore -> Verify active on list
    await tabletComboTable.getByRole("link", { name: /^sửa$/i }).first().click();
    await expect(page).toHaveURL(/\/admin\/combos\/[^/]+\/edit$/);

    await page.mouse.move(0, 0);
    const archiveButton = page.getByRole("button", { name: /lưu trữ combo/i });
    const red = "rgb(185, 28, 28)";
    await expect(archiveButton).toHaveCSS(
      "background-color",
      "rgb(255, 255, 255)",
    );
    await expect(archiveButton).toHaveCSS("border-top-width", "1px");
    await expect(archiveButton).toHaveCSS("border-top-color", red);
    await expect(archiveButton).toHaveCSS("color", red);
    await expect(page.getByRole("button", { name: /lưu combo/i })).toHaveCSS(
      "background-color",
      red,
    );
    await archiveButton.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const confirmArchive = dialog.getByRole("button", {
      name: /xác nhận lưu trữ/i,
    });
    await expect(confirmArchive).toHaveCSS("background-color", red);
    await confirmArchive.click();
    await expect(page.getByText(/đã lưu trữ combo/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /khôi phục combo/i })).toBeVisible();

    await page.getByRole("link", { name: /quay lại danh sách/i }).click();
    await expect(page).toHaveURL(/\/admin\/combos\?q=/);
    await page.getByLabel(/trạng thái/i).selectOption("archived");
    await expect(page).toHaveURL(/status=archived/);
    await expect(page.getByText(comboName)).toBeVisible();
    await expect(
      page.getByRole("table").getByText(/^đã lưu trữ$/i),
    ).toBeVisible();

    await page
      .getByRole("table")
      .getByRole("link", { name: /^sửa$/i })
      .first()
      .click();
    await expect(page).toHaveURL(/\/admin\/combos\/[^/]+\/edit$/);
    await page.getByRole("button", { name: /khôi phục combo/i }).click();
    await expect(page.getByText(/đã khôi phục combo/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /lưu trữ combo/i })).toBeVisible();

    await page.getByRole("link", { name: /quay lại danh sách/i }).click();
    await page.getByLabel(/trạng thái/i).selectOption("active");
    await expect(page).toHaveURL(/status=active/);
    await expect(page.getByText(comboName)).toBeVisible();
    await expect(
      page.getByRole("table").getByText(/^đang áp dụng$/i),
    ).toBeVisible();

    // 8. Mobile 360px check across all 4 screens: card layout (< 768px), Sửa only on combo card, zero overflow
    await page.setViewportSize({ width: 360, height: 800 });
    await expect(
      page.getByRole("list", { name: /danh sách combo bắp nước/i }),
    ).toBeVisible();
    await expect(page.getByRole("table")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /lưu trữ|khôi phục/i })).toHaveCount(0);
    await expectNoHorizontalOverflow(page);

    const mobileComboEditBox = await page
      .getByRole("link", { name: /^sửa$/i })
      .first()
      .boundingBox();
    expect(mobileComboEditBox).not.toBeNull();
    expect(
      (mobileComboEditBox?.x ?? 0) + (mobileComboEditBox?.width ?? 0),
    ).toBeLessThanOrEqual(360);

    await page.getByRole("link", { name: /^sửa$/i }).first().click();
    await expect(page).toHaveURL(/\/admin\/combos\/[^/]+\/edit$/);
    await expect(page.getByRole("button", { name: /lưu trữ combo/i })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.goto("/admin/combos/new");
    await expect(page).toHaveURL(/\/admin\/combos\/new$/);
    await expectNoHorizontalOverflow(page);

    await page.goto("/admin/prices");
    await expect(
      page.getByRole("list", { name: /danh sách bảng giá vé/i }),
    ).toBeVisible();
    await expect(page.getByRole("table")).toHaveCount(0);
    await expectNoHorizontalOverflow(page);

    const mobilePriceEditBox = await page
      .getByRole("link", { name: /^sửa$/i })
      .first()
      .boundingBox();
    expect(mobilePriceEditBox).not.toBeNull();
    expect(
      (mobilePriceEditBox?.x ?? 0) + (mobilePriceEditBox?.width ?? 0),
    ).toBeLessThanOrEqual(360);

    await page.getByRole("link", { name: /^tạo bảng giá$/i }).click();
    await expect(page).toHaveURL(/\/admin\/prices\/new$/);
    await expectNoHorizontalOverflow(page);
  });
});
