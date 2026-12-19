import { useEffect, useRef, useState } from "react";
import { Armchair } from "lucide-react";
export function SeatGrid({ items, selected, choose, focusRequest }) {
  const refs = useRef(new Map()),
    [focused, setFocused] = useState(null);
  useEffect(() => {
    if (focusRequest) refs.current.get(focusRequest.id)?.focus();
  }, [focusRequest]);
  const rows = [...new Set(items.map((s) => s.gridY))];
  const tab = items.some((s) => s.draftId === focused)
    ? focused
    : items[0]?.draftId;
  function move(e, unit) {
    const dirs = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const dir = dirs[e.key];
    if (!dir) return;
    e.preventDefault();
    const [dx, dy] = dir;
    const choices = items.filter((s) =>
      dx
        ? s.gridY === unit.gridY && (s.gridX - unit.gridX) * dx > 0
        : (s.gridY - unit.gridY) * dy > 0,
    );
    choices.sort((a, b) =>
      dx
        ? (a.gridX - b.gridX) * dx
        : (a.gridY - b.gridY) * dy ||
          Math.abs(a.gridX - unit.gridX) - Math.abs(b.gridX - unit.gridX),
    );
    if (choices.length) refs.current.get(choices[0].draftId)?.focus();
  }
  // Compress a run of empty columns into one aisle, preserving alignment across rows.
  const coordinates = [
    ...new Set(items.flatMap((u) => u.members.map((_, i) => u.gridX + i))),
  ].sort((a, b) => a - b);
  const columns = new Map(),
    tracks = ["24px"];
  coordinates.forEach((x, i) => {
    if (i && x > coordinates[i - 1] + 1) tracks.push("48px");
    tracks.push("44px");
    columns.set(x, tracks.length);
  });
  tracks.push("24px");
  return (
    <section className="map-preview venue-card" aria-label="Sơ đồ phòng">
      <div className="map-screen">MÀN HÌNH</div>
      {items.length === 0 ? (
        <p>Phòng chưa có ghế. Thêm hàng để bắt đầu.</p>
      ) : (
        <div className="map-scroll" role="group" aria-label="Các hàng ghế">
          {rows.map((y, r) => {
            const row = items.filter((s) => s.gridY === y);
            return (
              <div
                className="map-row"
                key={y}
                style={{ gridTemplateColumns: tracks.join(" ") }}
              >
                <b style={{ gridColumn: 1, gridRow: 2 }}>{row[0].rowLabel}</b>
                {r === 0 &&
                  [...new Set(row.map((s) => s.segmentIndex))].map(
                    (segment, i) => {
                      const group = row.filter(
                          (s) => s.segmentIndex === segment,
                        ),
                        first = columns.get(group[0].gridX),
                        last = group.at(-1);
                      return (
                        <small
                          className="map-group"
                          key={segment}
                          style={{
                            gridRow: 1,
                            gridColumn:
                              first +
                              " / " +
                              (columns.get(last.gridX) + last.members.length),
                          }}
                        >
                          Đoạn {i + 1}
                        </small>
                      );
                    },
                  )}
                {row.map((s, k) => {
                  const col = columns.get(s.gridX),
                    prev = row[k - 1];
                  return (
                    <div className="map-cell" key={s.draftId}>
                      {prev && s.gridX > prev.gridX + prev.members.length && (
                        <span
                          className="map-aisle"
                          style={{ gridRow: 2, gridColumn: col - 1 }}
                          aria-label="Lối đi"
                        >
                          {!r ? "Lối đi" : ""}
                        </span>
                      )}
                      <button
                        type="button"
                        ref={(n) => {
                          if (n) refs.current.set(s.draftId, n);
                          else refs.current.delete(s.draftId);
                        }}
                        tabIndex={s.draftId === tab ? 0 : -1}
                        style={{
                          gridRow: 2,
                          gridColumnStart: col,
                          gridColumnEnd: "span " + s.members.length,
                        }}
                        aria-label={s.name}
                        aria-pressed={s.members.includes(selected)}
                        className={s.coupleGroup ? "pair" : ""}
                        onFocus={() => setFocused(s.draftId)}
                        onKeyDown={(e) => move(e, s)}
                        onClick={() => choose(s.index)}
                      >
                        {s.seatType === "vip" && <small>VIP</small>}
                        {s.coupleGroup && <Armchair size={14} />} {s.name}
                      </button>
                    </div>
                  );
                })}
                <b style={{ gridRow: 2, gridColumn: tracks.length }}>
                  {row.at(-1).rowLabel}
                </b>
              </div>
            );
          })}
        </div>
      )}
      <footer>
        <span>□ Thường</span>
        <span>VIP</span>
        <span>
          <Armchair size={16} /> Ghế đôi (ghép cặp)
        </span>
      </footer>
    </section>
  );
}
