"use client";

import React, { useEffect, useRef, useState } from "react";
import { Search, SlidersHorizontal, X } from "lucide-react";

export interface MobileFilterOption<T extends string = string> {
  id: T;
  label: string;
  count?: number;
}

export interface MobileSearchFilterBarProps<T extends string = string> {
  searchQuery: string;
  onSearchChange: (value: string) => void;
  placeholder?: string;
  searchAriaLabel?: string;
  filterOptions: MobileFilterOption<T>[];
  activeFilter: T;
  onFilterChange: (filter: T) => void;
  filterAriaLabel?: string;
  className?: string;
}

/** Reusable mobile search input paired with an inline filter dropdown pill. */
export function MobileSearchFilterBar<T extends string = string>({
  searchQuery,
  onSearchChange,
  placeholder = "Search...",
  searchAriaLabel = "Search",
  filterOptions,
  activeFilter,
  onFilterChange,
  filterAriaLabel = "Filter items",
  className = "",
}: MobileSearchFilterBarProps<T>) {
  const [isFilterMenuOpen, setIsFilterMenuOpen] = useState(false);
  const filterMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isFilterMenuOpen) return;
    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      if (
        filterMenuRef.current &&
        !filterMenuRef.current.contains(event.target as Node)
      ) {
        setIsFilterMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
    };
  }, [isFilterMenuOpen]);

  const activeOption =
    filterOptions.find((opt) => opt.id === activeFilter) ?? filterOptions[0];

  return (
    <div
      className={`relative flex items-center bg-hospital-card rounded-2xl border border-hospital-border shadow-2xs px-3.5 h-11 ${className}`}
    >
      <Search
        className="w-4 h-4 text-hospital-textSubtle shrink-0 mr-2.5 pointer-events-none"
        aria-hidden="true"
      />
      <input
        type="text"
        placeholder={placeholder}
        value={searchQuery}
        onChange={(e) => onSearchChange(e.target.value)}
        aria-label={searchAriaLabel}
        className="flex-1 min-w-0 bg-transparent text-xs font-medium text-hospital-textMain placeholder:text-hospital-textSubtle focus:outline-hidden"
      />
      {searchQuery && (
        <button
          type="button"
          onClick={() => onSearchChange("")}
          aria-label="Clear search"
          className="p-1 text-hospital-textSubtle hover:text-hospital-textMain rounded-lg transition-colors cursor-pointer shrink-0"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      )}

      {filterOptions.length > 0 && (
        <>
          <div className="w-px h-5 bg-hospital-border mx-2.5 shrink-0" />
          <div className="relative shrink-0" ref={filterMenuRef}>
            <button
              type="button"
              onClick={() => setIsFilterMenuOpen((prev) => !prev)}
              aria-expanded={isFilterMenuOpen}
              aria-haspopup="listbox"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-hospital-textMain py-1 px-0.5 cursor-pointer"
            >
              <SlidersHorizontal
                className="w-3.5 h-3.5 text-brand-700 shrink-0"
                aria-hidden="true"
              />
              <span className="tabular-nums whitespace-nowrap">
                {activeOption?.label}
                {typeof activeOption?.count === "number"
                  ? ` (${activeOption.count})`
                  : ""}
              </span>
            </button>

            {isFilterMenuOpen && (
              <div
                role="listbox"
                aria-label={filterAriaLabel}
                className="absolute right-0 top-full mt-2.5 w-44 bg-hospital-card rounded-2xl border border-hospital-border shadow-xl p-1.5 z-40"
              >
                {filterOptions.map((opt) => {
                  const isSelected = activeFilter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onClick={() => {
                        onFilterChange(opt.id);
                        setIsFilterMenuOpen(false);
                      }}
                      className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer ${
                        isSelected
                          ? "bg-brand-50 text-brand-700 font-semibold"
                          : "text-hospital-textMain hover:bg-hospital-surface font-medium"
                      }`}
                    >
                      <span>{opt.label}</span>
                      {typeof opt.count === "number" && (
                        <span className="tabular-nums text-[11px] text-hospital-textSubtle">
                          {opt.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export const SearchFilterBar = MobileSearchFilterBar;
export type SearchFilterBarProps<T extends string = string> = MobileSearchFilterBarProps<T>;
export type FilterOption<T extends string = string> = MobileFilterOption<T>;
