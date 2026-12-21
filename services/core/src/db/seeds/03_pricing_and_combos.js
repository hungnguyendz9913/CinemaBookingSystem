import { DEMO_CLUSTERS } from "./01_roles_and_demo_users.js";

const DEMO_ADMIN_ID = "aaaa4444-4444-4444-8444-444444444444";

export const DEMO_HOLIDAY_DATES = [
  {
    holiday_date: "2026-01-01",
    name: "Tết Dương lịch 2026",
    is_active: true,
    created_by: DEMO_ADMIN_ID,
  },
  {
    holiday_date: "2026-04-30",
    name: "Ngày Giải phóng miền Nam",
    is_active: true,
    created_by: DEMO_ADMIN_ID,
  },
  {
    holiday_date: "2026-05-01",
    name: "Ngày Quốc tế Lao động",
    is_active: true,
    created_by: DEMO_ADMIN_ID,
  },
  {
    holiday_date: "2026-09-02",
    name: "Quốc Khánh 2/9",
    is_active: true,
    created_by: DEMO_ADMIN_ID,
  },
  {
    holiday_date: "2027-01-01",
    name: "Tết Dương lịch 2027",
    is_active: true,
    created_by: DEMO_ADMIN_ID,
  },
];

export const DEMO_PRICE_TABLES = [
  {
    id: "bbbb1111-1111-4111-8111-111111111111",
    name: "Bảng giá tiêu chuẩn toàn hệ thống",
    cinema_cluster_id: null,
    format: null,
    day_type: null,
    time_slot: null,
    regular_price_vnd: 75000,
    vip_price_vnd: 100000,
    couple_price_vnd: 180000,
    priority: 0,
    valid_from: null,
    valid_to: null,
    is_active: true,
  },
  {
    id: "bbbb2222-2222-4222-8222-222222222222",
    name: "Giá cuối tuần buổi tối",
    cinema_cluster_id: null,
    format: null,
    day_type: "weekend",
    time_slot: "evening",
    regular_price_vnd: 95000,
    vip_price_vnd: 120000,
    couple_price_vnd: 220000,
    priority: 10,
    valid_from: null,
    valid_to: null,
    is_active: true,
  },
  {
    id: "bbbb3333-3333-4333-8333-333333333333",
    name: "Ưu đãi sáng ngày thường Quận 1",
    cinema_cluster_id: DEMO_CLUSTERS[0].id,
    format: null,
    day_type: "weekday",
    time_slot: "morning",
    regular_price_vnd: 65000,
    vip_price_vnd: 85000,
    couple_price_vnd: 160000,
    priority: 15,
    valid_from: null,
    valid_to: null,
    is_active: true,
  },
  {
    id: "bbbb4444-4444-4444-8444-444444444444",
    name: "Phụ thu định dạng IMAX",
    cinema_cluster_id: null,
    format: "imax",
    day_type: null,
    time_slot: null,
    regular_price_vnd: 130000,
    vip_price_vnd: 160000,
    couple_price_vnd: 300000,
    priority: 20,
    valid_from: null,
    valid_to: null,
    is_active: true,
  },
  {
    id: "bbbb5555-5555-4555-8555-555555555555",
    name: "Bảng giá ngày lễ toàn hệ thống",
    cinema_cluster_id: null,
    format: null,
    day_type: "holiday",
    time_slot: null,
    regular_price_vnd: 110000,
    vip_price_vnd: 140000,
    couple_price_vnd: 260000,
    priority: 30,
    valid_from: null,
    valid_to: null,
    is_active: true,
  },
];

export const DEMO_CONCESSION_COMBOS = [
  {
    id: "cccc1111-1111-4111-8111-111111111111",
    name: "Combo Solo",
    description: "1 Bắp rang bơ vừa + 1 Nước ngọt vừa",
    unit_price_vnd: 65000,
    is_active: true,
  },
  {
    id: "cccc2222-2222-4222-8222-222222222222",
    name: "Combo Đôi",
    description: "1 Bắp rang bơ lớn + 2 Nước ngọt lớn",
    unit_price_vnd: 95000,
    is_active: true,
  },
  {
    id: "cccc3333-3333-4333-8333-333333333333",
    name: "Combo Gia Đình",
    description: "2 Bắp rang bơ lớn + 4 Nước ngọt lớn",
    unit_price_vnd: 175000,
    is_active: true,
  },
  {
    id: "cccc4444-4444-4444-8444-444444444444",
    name: "Bắp Rang Phô Mai Lớn",
    description: "1 Hộp bắp rang vị phô mai cỡ lớn",
    unit_price_vnd: 55000,
    is_active: true,
  },
  {
    id: "cccc5555-5555-4555-8555-555555555555",
    name: "Combo Mùa Hè (Đã lưu trữ)",
    description: "Combo khuyến mãi theo mùa đã ngừng áp dụng cho đơn mới",
    unit_price_vnd: 49000,
    is_active: false,
  },
];

/**
 * Idempotent Core pricing & concession demo seed (OPS-04).
 * Seeds conflict-free sample price tables, holiday dates, and active/archived combos
 * only when DEMO_SEED_ENABLED=true outside production.
 * @param {import("knex").Knex} knex
 */
export async function seed(knex) {
  const demoSeedEnabled =
    process.env.DEMO_SEED_ENABLED === "true" &&
    process.env.NODE_ENV !== "production";

  if (!demoSeedEnabled) {
    return;
  }

  const adminExists = await knex("users")
    .where({ id: DEMO_ADMIN_ID })
    .first("id");

  const holidaysToInsert = DEMO_HOLIDAY_DATES.map((holiday) => ({
    ...holiday,
    created_by: adminExists ? DEMO_ADMIN_ID : null,
  }));

  await knex("holiday_dates")
    .insert(holidaysToInsert)
    .onConflict("holiday_date")
    .ignore();

  await knex("price_tables")
    .insert(DEMO_PRICE_TABLES)
    .onConflict("id")
    .ignore();

  await knex("concession_combos")
    .insert(DEMO_CONCESSION_COMBOS)
    .onConflict("id")
    .ignore();
}
