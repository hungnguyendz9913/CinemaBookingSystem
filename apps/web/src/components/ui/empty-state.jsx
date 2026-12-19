import { Button } from "./button.jsx";

/**
 * Accessible empty-state panel distinguishing initial empty data from filtered no-match (`COMMON-04`).
 * @param {{
 *   title: string,
 *   description: string,
 *   actionLabel?: string,
 *   onAction?: () => void,
 * }} props
 */
export function EmptyState({ title, description, actionLabel, onAction }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border)] bg-[var(--card)] px-6 py-10 text-center">
      <h2 className="text-base font-semibold text-[var(--foreground)]">
        {title}
      </h2>
      <p className="mt-1 max-w-md text-sm text-[var(--muted-foreground)]">
        {description}
      </p>
      {actionLabel && onAction && (
        <Button
          type="button"
          variant="outline"
          size="compact"
          onClick={onAction}
          className="mt-4"
        >
          {actionLabel}
        </Button>
      )}
    </div>
  );
}
