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

/**
 * Idempotent Core database seed (OPS-04).
 * Always seeds fixed system roles; seeds local/test demo clusters & users only when DEMO_SEED_ENABLED=true outside production.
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
    .merge(["name", "location", "is_active"]);

  const bcryptRounds = process.env.NODE_ENV === "test" ? 10 : 12;
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, bcryptRounds);
  const now = new Date();

  const demoUsers = [
    {
      id: "aaaa1111-1111-4111-8111-111111111111",
      email: "customer@cinema.local",
      full_name: "Nguyễn Khách Hàng",
      phone: "0901000001",
      password_hash: passwordHash,
      role_code: "customer",
      cinema_cluster_id: null,
      email_verified_at: now,
      session_version: 1,
      is_locked: false,
    },
    {
      id: "aaaa2222-2222-4222-8222-222222222222",
      email: "staff.q1@cinema.local",
      full_name: "Trần Nhân Viên Q1",
      phone: "0901000002",
      password_hash: passwordHash,
      role_code: "staff",
      cinema_cluster_id: DEMO_CLUSTERS[0].id,
      email_verified_at: now,
      session_version: 1,
      is_locked: false,
    },
    {
      id: "aaaa3333-3333-4333-8333-333333333333",
      email: "manager.q1@cinema.local",
      full_name: "Lê Quản Lý Q1",
      phone: "0901000003",
      password_hash: passwordHash,
      role_code: "manager",
      cinema_cluster_id: DEMO_CLUSTERS[0].id,
      email_verified_at: now,
      session_version: 1,
      is_locked: false,
    },
    {
      id: "aaaa4444-4444-4444-8444-444444444444",
      email: "admin@cinema.local",
      full_name: "Phạm Quản Trị",
      phone: "0901000004",
      password_hash: passwordHash,
      role_code: "admin",
      cinema_cluster_id: null,
      email_verified_at: now,
      session_version: 1,
      is_locked: false,
    },
    {
      id: "aaaa5555-5555-4555-8555-555555555555",
      email: "staff.pwtest@cinema.local",
      full_name: "Phạm Nhân Viên Đổi Mật Khẩu",
      phone: "0901000005",
      password_hash: passwordHash,
      role_code: "staff",
      cinema_cluster_id: DEMO_CLUSTERS[0].id,
      email_verified_at: now,
      session_version: 1,
      is_locked: false,
    },
  ];

  await knex("users").insert(demoUsers).onConflict("email").ignore();
}
