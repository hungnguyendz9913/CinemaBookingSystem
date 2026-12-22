import { useEffect, useId, useState } from "react";
import { renderHighlightedMatch } from "../../lib/search-highlight.jsx";
import { Input } from "../ui/input.jsx";

/**
 * Accessible search input with debounced 3-item Vietnamese accent-insensitive suggestion listbox.
 * Key on `initialValue` (and/or reset counter) when the URL query changes externally.
 * @param {{
 *   id: string,
 *   name?: string,
 *   initialValue?: string,
 *   suggestions: Array<{ id: string, label: string }>,
 *   onDebouncedQueryChange: (debouncedQuery: string) => void,
 *   onSelectSuggestion: (label: string) => void,
 *   listboxLabel: string,
 *   placeholder?: string,
 *   maxLength?: number,
 * }} props
 */
export function CatalogSearchAutocomplete({
  id,
  name = "q",
  initialValue = "",
  suggestions,
  onDebouncedQueryChange,
  onSelectSuggestion,
  listboxLabel,
  placeholder,
  maxLength = 100,
}) {
  const listboxId = useId();
  const [draft, setDraft] = useState(initialValue);
  const [debouncedDraft, setDebouncedDraft] = useState("");
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  useEffect(() => {
    if (!dropdownOpen) {
      onDebouncedQueryChange("");
      return undefined;
    }
    const timer = setTimeout(() => {
      const trimmed = draft.trim();
      setDebouncedDraft(trimmed);
      onDebouncedQueryChange(trimmed);
    }, 200);
    return () => clearTimeout(timer);
  }, [draft, dropdownOpen, onDebouncedQueryChange]);

  const visibleSuggestions = suggestions.slice(0, 3);
  const showDropdown =
    dropdownOpen &&
    debouncedDraft.length >= 1 &&
    visibleSuggestions.length > 0;

  function handleSelect(label) {
    setDraft(label);
    setDropdownOpen(false);
    setActiveIndex(-1);
    onSelectSuggestion(label);
  }

  function handleKeyDown(event) {
    if (!showDropdown) {
      if (event.key === "Escape") {
        setDropdownOpen(false);
      }
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % visibleSuggestions.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) =>
        prev <= 0 ? visibleSuggestions.length - 1 : prev - 1,
      );
    } else if (event.key === "Escape") {
      event.preventDefault();
      setDropdownOpen(false);
      setActiveIndex(-1);
    } else if (event.key === "Enter") {
      if (activeIndex >= 0) {
        const selected = visibleSuggestions[activeIndex];
        if (selected) {
          event.preventDefault();
          handleSelect(selected.label);
        }
      } else {
        setDropdownOpen(false);
        setActiveIndex(-1);
      }
    }
  }

  return (
    <div className="relative min-w-0 flex-1">
      <Input
        id={id}
        name={name}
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
        value={draft}
        onChange={(event) => {
          const nextValue = event.target.value;
          setDraft(nextValue);
          setActiveIndex(-1);
          setDropdownOpen(nextValue.trim().length >= 1);
        }}
        onFocus={() => {
          if (draft.trim().length >= 1) {
            setDropdownOpen(true);
          }
        }}
        onBlur={() => {
          setDropdownOpen(false);
          setActiveIndex(-1);
        }}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        maxLength={maxLength}
      />
      {showDropdown && (
        <ul
          id={listboxId}
          role="listbox"
          aria-label={listboxLabel}
          className="absolute left-0 right-0 top-full z-20 mt-1 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--card)] py-1 shadow-lg"
        >
          {visibleSuggestions.map((item, idx) => {
            const isActive = idx === activeIndex;
            return (
              <li
                key={item.id}
                id={`${listboxId}-opt-${idx}`}
                role="option"
                aria-selected={isActive}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => handleSelect(item.label)}
                className={`flex min-h-11 cursor-pointer items-center px-3.5 py-2 text-sm transition-colors ${
                  isActive
                    ? "bg-[var(--muted)] text-[var(--foreground)]"
                    : "text-[var(--foreground)] hover:bg-[var(--muted)]"
                }`}
              >
                <span className="truncate">
                  {renderHighlightedMatch(item.label, debouncedDraft)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
