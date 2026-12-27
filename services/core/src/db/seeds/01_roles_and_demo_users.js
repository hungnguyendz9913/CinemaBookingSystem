import bcrypt from "bcrypt";

const SYSTEM_ROLES = [
  { code: "customer", name: "Customer" },
  { code: "staff", name: "Staff" },
  { code: "manager", name: "Manager" },
  { code: "admin", name: "Administrator" },
];

export const DEMO_CLUSTERS = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    name: "Cinema Quận 1",
    location: "123 Lê Lợi, Quận 1, TP. Hồ Chí Minh",
    is_active: true,
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    name: "Cinema Thủ Đức",
    location: "456 Võ Văn Ngân, TP. Thủ Đức, TP. Hồ Chí Minh",
    is_active: true,
  },
];

const DEMO_PASSWORD = "DemoPassword123!";

export const DEMO_USERS = Object.freeze([
  {
    id: "aaaa1111-1111-4111-8111-111111111111",
    email: "customer@cinema.local",
    full_name: "Nguyễn Khách Hàng",
    phone: "0901000001",
    role_code: "customer",
    cinema_cluster_id: null,
  },
  {
    id: "aaaa2222-2222-4222-8222-222222222222",
    email: "staff.q1@cinema.local",
    full_name: "Trần Nhân Viên Q1",
    phone: "0901000002",
    role_code: "staff",
    cinema_cluster_id: DEMO_CLUSTERS[0].id,
  },
  {
    id: "aaaa3333-3333-4333-8333-333333333333",
    email: "manager.q1@cinema.local",
    full_name: "Lê Quản Lý Q1",
    phone: "0901000003",
    role_code: "manager",
    cinema_cluster_id: DEMO_CLUSTERS[0].id,
  },
  {
    id: "aaaa4444-4444-4444-8444-444444444444",
    email: "admin@cinema.local",
    full_name: "Phạm Quản Trị",
    phone: "0901000004",
    role_code: "admin",
    cinema_cluster_id: null,
  },
  {
    id: "aaaa5555-5555-4555-8555-555555555555",
    email: "staff.pwtest@cinema.local",
    full_name: "Phạm Nhân Viên Đổi Mật Khẩu",
    phone: "0901000005",
    role_code: "staff",
    cinema_cluster_id: DEMO_CLUSTERS[0].id,
  },
  {
    id: "aaaa6666-6666-4666-8666-666666666666",
    email: "staff.td@cinema.local",
    full_name: "Võ Nhân Viên TĐ",
    phone: "0901000006",
    role_code: "staff",
    cinema_cluster_id: DEMO_CLUSTERS[1].id,
  },
  {
    id: "aaaa7777-7777-4777-8777-777777777777",
    email: "manager.td@cinema.local",
    full_name: "Hoàng Quản Lý TĐ",
    phone: "0901000007",
    role_code: "manager",
    cinema_cluster_id: DEMO_CLUSTERS[1].id,
  },
]);

/**
 * Idempotent Core database seed (OPS-04).
 * Always restores fixed system roles. Seeds local/test demo clusters & users only when DEMO_SEED_ENABLED=true
 * outside production, and never overwrites administrator edits to them.
 * @param {import("knex").Knex} knex
 */
export async function seed(knex) {
  await knex("roles").insert(SYSTEM_ROLES).onConflict("code").merge(["name"]);

  const demoSeedEnabled =
    process.env.DEMO_SEED_ENABLED === "true" &&
    process.env.NODE_ENV !== "production";

  if (!demoSeedEnabled) {
    return;
  }

  await knex("cinema_clusters")
    .insert(DEMO_CLUSTERS)
    .onConflict("id")
    .ignore();

  const bcryptRounds = process.env.NODE_ENV === "test" ? 10 : 12;
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, bcryptRounds);
  const now = new Date();

  const demoUsers = DEMO_USERS.map((user) => ({
    ...user,
    password_hash: passwordHash,
    email_verified_at: now,
    session_version: 1,
    is_locked: false,
  }));

  await knex("users").insert(demoUsers).onConflict("email").ignore();
}
