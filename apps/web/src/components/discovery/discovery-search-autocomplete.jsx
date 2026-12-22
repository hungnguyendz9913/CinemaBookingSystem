import { Search, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useNavigate } from "react-router";
import { useMovieSuggestions } from "../../features/discovery/hooks.js";
import { groupMovieSuggestions } from "../../features/discovery/suggestions.js";
import { buildMovieDetailPath } from "../../features/discovery/url-state.js";
import { mapDiscoveryApiError } from "../../features/discovery/validation-messages.js";
import { renderHighlightedMatch } from "../../lib/search-highlight.jsx";
import { Alert } from "../ui/alert.jsx";
import { Badge } from "../ui/badge.jsx";
import { Button } from "../ui/button.jsx";
import { Input } from "../ui/input.jsx";

/**
 * Public movie search autocomplete combobox (`SCR-PUB-01`, `PUB-02`, `COMMON-11`).
 * Queries `PUB-02` only when trimmed input reaches 2+ characters, groups raw responses by `movieId`,
 * and routes every selected suggestion to `/movies/:movieId` (`SCR-PUB-02`), while explicit submit
 * supports 1–100 chars on `PUB-01`.
 * @param {{
 *   initialQuery?: string,
 *   filters?: {
 *     cinemaClusterId?: string,
 *     date?: string,
 *     format?: string,
 *     timeSlot?: string,
 *   },
 *   fromSearch?: string,
 *   onSubmitSearch: (trimmedQuery: string) => void,
 * }} props
 */
export function DiscoverySearchAutocomplete({
  initialQuery = "",
  filters = {},
  fromSearch = "",
  onSubmitSearch,
}) {
  const inputId = useId();
  const listboxId = useId();
  const navigate = useNavigate();

  const [prevInitialQuery, setPrevInitialQuery] = useState(initialQuery);
  const [draft, setDraft] = useState(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  if (initialQuery !== prevInitialQuery) {
    setPrevInitialQuery(initialQuery);
    setDraft(initialQuery);
  }

  useEffect(() => {
    const trimmed = draft.trim();
    if (trimmed.length < 2) {
      return undefined;
    }
    const timer = setTimeout(() => {
      setDebouncedQuery(trimmed);
    }, 200);
    return () => clearTimeout(timer);
  }, [draft]);

  const suggestionsQuery = useMovieSuggestions(
    {
      q: debouncedQuery,
      limit: 8,
      cinemaClusterId: filters.cinemaClusterId,
      date: filters.date,
      format: filters.format,
      timeSlot: filters.timeSlot,
    },
    { enabled: debouncedQuery.length >= 2 },
  );

  const suggestions = groupMovieSuggestions(suggestionsQuery.data?.items);
  const showDropdown =
    dropdownOpen && debouncedQuery.length >= 2 && suggestions.length > 0;

  const rateLimitError =
    suggestionsQuery.isError &&
    suggestionsQuery.error &&
    /** @type {any} */ (suggestionsQuery.error).status === 429
      ? mapDiscoveryApiError(suggestionsQuery.error, {
          context: "suggestions",
        })
      : null;

  /**
   * @param {{
   *   movieId: string,
   *   title: string,
   *   subLabel: string | null,
   * }} item
   */
  function handleSelectSuggestion(item) {
    setDropdownOpen(false);
    setActiveIndex(-1);
    navigate(buildMovieDetailPath(item.movieId, { search: fromSearch, filters }), {
      state: { fromSearch },
    });
  }

  /** @param {import("react").FormEvent} event */
  function handleFormSubmit(event) {
    event.preventDefault();
    setDropdownOpen(false);
    setActiveIndex(-1);
    onSubmitSearch(draft.trim());
  }

  /** @param {import("react").KeyboardEvent<HTMLInputElement>} event */
  function handleKeyDown(event) {
    if (event.key === "Escape") {
      if (showDropdown) {
        event.preventDefault();
      }
      setDropdownOpen(false);
      setActiveIndex(-1);
      return;
    }

    if (!showDropdown) {
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % suggestions.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) =>
        prev <= 0 ? suggestions.length - 1 : prev - 1,
      );
    } else if (event.key === "Enter" && activeIndex >= 0) {
      const selected = suggestions[activeIndex];
      if (selected) {
        event.preventDefault();
        handleSelectSuggestion(selected);
      }
    }
  }

  return (
    <div className="space-y-2">
      <form
        onSubmit={handleFormSubmit}
        role="search"
        aria-label="Tìm kiếm phim và suất chiếu"
        className="flex flex-col gap-2 sm:flex-row sm:items-center"
      >
        <div className="relative min-w-0 flex-1">
          <label htmlFor={inputId} className="sr-only">
            Tìm phim hoặc rạp chiếu
          </label>
          <div className="relative">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted-foreground)]"
            />
            <Input
              id={inputId}
              name="q"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={showDropdown}
              aria-controls={showDropdown ? listboxId : undefined}
              aria-activedescendant={
                showDropdown && activeIndex >= 0
                  ? `${listboxId}-opt-${activeIndex}`
                  : undefined
              }
              autoComplete="off"
              maxLength={100}
              value={draft}
              onChange={(event) => {
                const nextValue = event.target.value;
                setDraft(nextValue);
                setActiveIndex(-1);
                if (nextValue.trim().length < 2) {
                  setDebouncedQuery("");
                  setDropdownOpen(false);
                } else {
                  setDropdownOpen(true);
                }
              }}
              onFocus={() => {
                if (draft.trim().length >= 2) {
                  setDropdownOpen(true);
                }
              }}
              onBlur={() => {
                setDropdownOpen(false);
                setActiveIndex(-1);
              }}
              onKeyDown={handleKeyDown}
              placeholder="Tìm tên phim hoặc rạp chiếu..."
              className="pl-9 pr-10"
            />
            {draft.length > 0 && (
              <button
                type="button"
                aria-label="Xóa từ khóa tìm kiếm"
                onClick={() => {
                  setDraft("");
                  setDebouncedQuery("");
                  setDropdownOpen(false);
                  setActiveIndex(-1);
                  if (initialQuery) {
                    onSubmitSearch("");
                  }
                }}
                className="absolute right-1.5 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ring)]"
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </button>
            )}
          </div>

          {showDropdown && (
            <ul
              id={listboxId}
              role="listbox"
              aria-label="Gợi ý phim"
              className="absolute left-0 right-0 top-full z-30 mt-1 max-h-80 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--card)] py-1 shadow-lg"
            >
              {suggestions.map((item, idx) => {
                const isActive = idx === activeIndex;

                return (
                  <li
                    key={item.movieId}
                    id={`${listboxId}-opt-${idx}`}
                    role="option"
                    aria-selected={isActive}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => handleSelectSuggestion(item)}
                    className={`flex min-h-11 cursor-pointer items-center justify-between gap-3 px-3.5 py-2 text-sm transition-colors ${
                      isActive
                        ? "bg-[var(--muted)] text-[var(--foreground)]"
                        : "text-[var(--foreground)] hover:bg-[var(--muted)]"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">
                        {renderHighlightedMatch(item.title, debouncedQuery)}
                      </p>
                      {item.subLabel && (
                        <p className="truncate text-xs text-[var(--muted-foreground)]">
                          {renderHighlightedMatch(item.subLabel, debouncedQuery)}
                        </p>
                      )}
                    </div>
                    <Badge variant="neutral" className="shrink-0">
                      Phim
                    </Badge>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <Button type="submit" className="shrink-0">
          Tìm
        </Button>
      </form>

      {rateLimitError && (
        <Alert variant="warning" title={rateLimitError.title}>
          <p>{rateLimitError.message}</p>
        </Alert>
      )}
    </div>
  );
}
