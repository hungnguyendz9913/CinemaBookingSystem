import { Button } from "../../components/ui/button.jsx";
import { Card } from "../../components/ui/card.jsx";
import { cn } from "../../lib/cn.js";

const seatLabels = { regular: "Thường", vip: "VIP", couple: "Ghế đôi" };
const seatTypes = { regular: "T", vip: "V", couple: "Đ" };
const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

function focusNeighbor(event) {
  const direction = directions[event.key];
  if (!direction) return;
  const grid = event.currentTarget.closest("[data-seat-map]");
  const { x, y } = event.currentTarget.dataset;
  const [dx, dy] = direction;
  const candidates = [...grid.querySelectorAll("button[data-x]:enabled")].map((button) => {
    const deltaX = Number(button.dataset.x) - Number(x);
    const deltaY = Number(button.dataset.y) - Number(y);
    return { button, forward: deltaX * dx + deltaY * dy, across: Math.abs(dx ? deltaY : deltaX) };
  }).filter(({ forward }) => forward > 0).sort((a, b) => a.across - b.across || a.forward - b.forward);
  if (candidates.length) {
    event.preventDefault();
    candidates[0].button.focus();
  }
}

export function SeatMap({ units, selectedIds, heldIds, disabled, onToggle }) {
  if (!units.length) return <Card>Chưa có sơ đồ ghế khả dụng cho suất chiếu này.</Card>;
  const slots = units.flatMap((unit) => unit.slots);
  const columns = Math.max(...slots.map(({ gridX }) => gridX)) + 1;
  const rows = Math.max(...slots.map(({ gridY }) => gridY)) + 1;
  return (
    <Card className="min-w-0 space-y-4">
      <h2 className="text-lg font-semibold">Sơ đồ ghế</h2>
      <div className="mx-auto max-w-lg rounded-t-[50%] border-t-4 border-[var(--primary)] pt-2 text-center text-sm font-semibold">
        Màn hình
      </div>
      <div className="max-w-full overflow-x-auto py-2" tabIndex={0} aria-label="Cuộn sơ đồ ghế nếu cần">
        <div className="mx-auto grid w-max gap-1" data-seat-map
          style={{ gridTemplateColumns: `repeat(${columns}, minmax(44px, max-content))`, gridTemplateRows: `repeat(${rows}, minmax(44px, auto))` }}>
          {units.map((unit) => {
            const owned = heldIds.includes(unit.unitId);
            const selected = selectedIds.includes(unit.unitId);
            const status = owned ? "Bạn đang giữ" : unit.status === "booked" ? "Đã đặt" : unit.status === "held" ? "Đang được giữ" : "Còn trống";
            const label = unit.slots.map((slot) => slot.label).join(" / ");
            const { gridX, gridY } = unit.slots[0];
            const symbol = owned ? "✓" : unit.status !== "available" ? "×" : selected ? "+" : seatTypes[unit.seatType];
            return <Button key={unit.unitId} variant={selected ? "primary" : "outline"} size="compact"
              className={cn("min-w-11 flex-col gap-0 px-1", owned && "border-2 border-current")}
              disabled={disabled || (!owned && unit.status !== "available")}
              aria-label={`${label}, ${seatLabels[unit.seatType]}, ${status}`}
              aria-pressed={selected} data-x={gridX} data-y={gridY}
              onKeyDown={focusNeighbor} onClick={() => onToggle(unit.unitId)}
              style={{ gridColumn: `${gridX + 1} / span ${unit.slots.length}`, gridRow: gridY + 1 }}>
              <span className="text-xs leading-none">{label}</span><span aria-hidden="true" className="text-xs">{symbol}</span>
            </Button>;
          })}
        </div>
      </div>
      <ul aria-label="Chú giải ghế" className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {Object.entries(seatLabels).map(([type, label]) => <li key={type}>{seatTypes[type]} · {label}</li>)}
        <li>+ · Đang chọn</li><li>✓ · Bạn đang giữ</li><li>× · Không khả dụng</li>
      </ul>
    </Card>
  );
}
