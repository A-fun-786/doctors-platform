"use client";

import React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

export const DEFAULT_PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;

export interface PaginationBarProps {
  page: number;
  pageSize: number;
  totalItems: number;
  onPageChange: (nextPage: number) => void;
  onPageSizeChange?: (nextPageSize: number) => void;
  pageSizeOptions?: readonly number[];
  pageSizeAriaLabel?: string;
  className?: string;
}

function buildPageTokens(currentPage: number, totalPages: number): Array<number | "..."> {
  const tokens: Array<number | "..."> = [];
  for (let p = 1; p <= totalPages; p += 1) {
    if (p === 1 || p === totalPages || Math.abs(p - currentPage) <= 1) {
      tokens.push(p);
    } else if (tokens[tokens.length - 1] !== "...") {
      tokens.push("...");
    }
  }
  return tokens;
}

/**
 * Reusable Stitch-aligned pagination footer with range text, optional page-size select,
 * and numbered page buttons with ellipses.
 */
export function PaginationBar({
  page,
  pageSize,
  totalItems,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = DEFAULT_PAGE_SIZE_OPTIONS,
  pageSizeAriaLabel = "Items per page",
  className,
}: PaginationBarProps) {
  if (totalItems <= 0) return null;

  const totalPages = Math.max(1, Math.ceil(totalItems / Math.max(1, pageSize)));
  const currentPage = Math.min(Math.max(1, page), totalPages);
  const startIdx = (currentPage - 1) * pageSize + 1;
  const endIdx = Math.min(currentPage * pageSize, totalItems);
  const pageTokens = buildPageTokens(currentPage, totalPages);

  return (
    <div
      className={cn(
        "px-3 sm:px-4 py-2.5 sm:py-3 border-t border-hospital-border bg-white flex flex-col sm:flex-row flex-wrap items-center justify-center gap-2 sm:gap-4",
        className
      )}
    >
      <div className="flex items-center justify-center gap-2 sm:gap-2.5">
        <span className="text-[11px] sm:text-xs font-medium text-hospital-textSubtle tabular-nums">
          <span className="hidden sm:inline">Showing </span>
          {startIdx}–{endIdx} of {totalItems}
        </span>

        {onPageSizeChange && (
          <select
            aria-label={pageSizeAriaLabel}
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value) || pageSize)}
            className="h-8 sm:h-9 pl-2 sm:pl-2.5 pr-6 sm:pr-7 rounded-lg bg-white border border-hospital-border text-[11px] sm:text-xs font-semibold text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500 cursor-pointer"
          >
            {pageSizeOptions.map((opt) => (
              <option key={opt} value={opt}>
                {opt} / page
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="flex items-center justify-center gap-1 flex-wrap">
        <button
          type="button"
          disabled={currentPage <= 1}
          onClick={() => onPageChange(Math.max(1, currentPage - 1))}
          aria-label="Previous page"
          className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg border border-hospital-border bg-white hover:bg-slate-50 text-hospital-textMain inline-flex items-center justify-center transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
        >
          <ChevronLeft className="w-4 h-4" aria-hidden="true" />
        </button>

        <div className="flex items-center gap-1 flex-wrap">
          {pageTokens.map((token, idx) =>
            token === "..." ? (
              <span
                key={`ellipsis-${idx}`}
                className="px-1 sm:px-1.5 text-xs text-hospital-textSubtle select-none"
              >
                …
              </span>
            ) : (
              <button
                key={token}
                type="button"
                onClick={() => onPageChange(token)}
                aria-current={token === currentPage ? "page" : undefined}
                className={cn(
                  "min-w-[32px] sm:min-w-[36px] h-8 sm:h-9 px-1.5 sm:px-2 rounded-lg border text-xs font-semibold tabular-nums transition-colors cursor-pointer",
                  token === currentPage
                    ? "border-brand-700 bg-brand-700 text-white shadow-2xs"
                    : "border-hospital-border bg-white text-hospital-textMain hover:bg-slate-50"
                )}
              >
                {token}
              </button>
            )
          )}
        </div>

        <button
          type="button"
          disabled={currentPage >= totalPages}
          onClick={() => onPageChange(Math.min(totalPages, currentPage + 1))}
          aria-label="Next page"
          className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg border border-hospital-border bg-white hover:bg-slate-50 text-hospital-textMain inline-flex items-center justify-center transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
        >
          <ChevronRight className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

export default PaginationBar;
