import { PosterImage } from "../ui/poster-image.jsx";

/**
 * Fixed 2:3 movie poster preview delegating to shared `PosterImage` (`PERF-04`, `UI-04`).
 * @param {{
 *   posterUrl?: string | null,
 *   title?: string,
 *   className?: string,
 *   compact?: boolean,
 * }} props
 */
export function PosterPreview(props) {
  return <PosterImage {...props} />;
}
