import { useSyncExternalStore } from "react";
import { Alert } from "../../components/ui/alert.jsx";
import { Button } from "../../components/ui/button.jsx";
import { DataTable } from "../../components/ui/data-table.jsx";
import { Pagination } from "../../components/ui/pagination.jsx";
import { useActionFocus } from "./use-action-focus.js";

const MOBILE = "(max-width: 767px)";

function subscribe(callback) {
  const media = window.matchMedia?.(MOBILE);
  media?.addEventListener("change", callback);
  return () => media?.removeEventListener("change", callback);
}

function isMobile() {
  return window.matchMedia?.(MOBILE).matches ?? false;
}

/**
 * SCR-ADM-09 and SCR-ADM-11 share the catalog table and its loading,
 * empty and error states. Only populated mobile lists need a card layout.
 * @template T
 * @param {Parameters<typeof DataTable<T>>[0] & {
 *   renderMobileCard?: (item: T, index: number) => import("react").ReactNode
 * }} props
 */
export function PricingTable({ renderMobileCard, ...props }) {
  const rememberActionFocus = useActionFocus(
    Boolean(props.isFetching),
    props.page,
  );
  const noMatch =
    props.hasActiveFilters &&
    !props.items.length &&
    !props.isLoading &&
    !props.isFetching &&
    !props.isError;

  return (
    <>
      <span
        className="sr-only"
        role="status"
        aria-atomic="true"
        aria-label="Kết quả tìm kiếm"
      >
        {noMatch ? props.noMatchTitle : ""}
      </span>
      <PricingResults
        {...props}
        renderMobileCard={renderMobileCard}
        onPageChange={(nextPage) => {
          rememberActionFocus();
          props.onPageChange(nextPage);
        }}
      />
    </>
  );
}

/** @type {typeof PricingTable} */
function PricingResults({ renderMobileCard, ...props }) {
  const mobile = useSyncExternalStore(subscribe, isMobile, () => false);
  const { items, caption, getRowKey, isFetching, onRetry } = props;

  if (props.isLoading || !items.length) return <DataTable {...props} />;

  if (!mobile || !renderMobileCard) {
    return (
      <section
        aria-label={caption}
        className="min-w-0 [&_thead]:text-[13px] [&_thead]:normal-case [&_thead]:tracking-normal max-lg:[&_th]:px-2 max-lg:[&_td]:px-2"
      >
        <DataTable {...props} />
      </section>
    );
  }

  return (
    <div className="space-y-3">
      {props.isError && (
        <Alert variant="warning" title="Dữ liệu có thể đã cũ">
          <p>{props.errorMessage}</p>
          {onRetry && (
            <Button
              type="button"
              variant="outline"
              size="compact"
              onClick={onRetry}
            >
              Thử lại
            </Button>
          )}
        </Alert>
      )}
      {isFetching && <p role="status">Đang làm mới dữ liệu...</p>}
      <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--card)] shadow-xs">
        <ul
          aria-label={caption}
          className="divide-y divide-[var(--border-subtle)]"
        >
          {items.map((item, index) => (
            <li key={getRowKey(item)} className="break-words p-4">
              {renderMobileCard(item, index)}
            </li>
          ))}
        </ul>
        <Pagination
          page={props.page}
          pageSize={props.pageSize}
          totalItems={props.totalItems}
          itemCount={items.length}
          itemLabel={props.itemLabel}
          onPageChange={props.onPageChange}
          disabled={isFetching}
        />
      </div>
    </div>
  );
}
