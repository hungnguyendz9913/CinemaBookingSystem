import { CircleCheck, TriangleAlert } from "lucide-react";
import { layoutStatus } from "./venue-state.js";

export function RoomStatus({ room }) {
  const { published, label, eligibility } = layoutStatus(room);
  const Icon = published ? CircleCheck : TriangleAlert;
  return (
    <div>
      <span className={"venue-badge " + (published ? "ready" : "waiting")}>
        <Icon aria-hidden size={15} />
        {label}
      </span>
      <small className="block text-muted-foreground">{eligibility}</small>
    </div>
  );
}
