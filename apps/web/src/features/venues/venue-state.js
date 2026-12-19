import {
  cinemaClusterCreateSchema,
  screeningRoomCreateSchema,
} from "@cinema-booking-system/shared/schemas";

export function editorState(record, isRoom, name, location) {
  const values = isRoom ? { name } : { name, location };
  const schema = isRoom ? screeningRoomCreateSchema : cinemaClusterCreateSchema;
  const parsed = schema.safeParse(values);
  const dirty = Object.entries(values).some(
    ([field, value]) => value !== (record?.[field] ?? ""),
  );
  const errors = {};
  const changes = {};
  if (parsed.success) {
    for (const [key, value] of Object.entries(parsed.data)) {
      if (record?.[key] !== value) changes[key] = value;
    }
  } else {
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0]);
      const limit = key === "location" ? 255 : isRoom ? 100 : 150;
      errors[key] = "Vui lòng nhập từ 1 đến " + limit + " ký tự.";
    }
  }
  return { values, dirty, errors, changes, valid: parsed.success };
}

export function venueLinks(isRoom, cinemaId, search, state) {
  const cinemas = "/admin/cinemas";
  const base = isRoom ? cinemas + "/" + cinemaId + "/rooms" : cinemas;
  const clusterList = cinemas + (state?.clusterQuery ?? "");
  const back = isRoom ? base + (state?.roomQuery ?? "") : clusterList;
  const context = isRoom
    ? { clusterQuery: state?.clusterQuery, roomQuery: search }
    : { clusterQuery: search };
  return { base, clusterList, back, context };
}

export function layoutStatus(room) {
  const published = room.currentLayoutVersion != null;
  return {
    published,
    label: published ? "Đã cấu hình" : "Chưa có sơ đồ",
    eligibility: room.schedulable ? "Có thể xếp lịch" : "Chưa thể xếp lịch",
  };
}
