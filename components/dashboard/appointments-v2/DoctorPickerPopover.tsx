"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MatrixColumn } from "./types";
import { useAnchoredPopover } from "./useAnchoredPopover";

interface DoctorPickerPopoverProps {
  anchorEl: HTMLElement | null;
  isOpen: boolean;
  onClose: () => void;
  columns: MatrixColumn[];
  includeAll?: boolean;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  getDisabledReason?: (id: string) => string;
}

export default function DoctorPickerPopover({
  anchorEl,
  isOpen,
  onClose,
  columns,
  includeAll = false,
  selectedId,
  onSelect,
  getDisabledReason,
}: DoctorPickerPopoverProps) {
  const [query, setQuery] = useState("");
  const [highlightIdx, setHighlightIdx] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const coords = useAnchoredPopover({
    anchorEl,
    containerRef,
    isOpen,
    onClose,
    minWidth: 240,
    estimatedHeight: 220,
    maxHeight: 360,
  });

  const items = useMemo(() => {
    const base = includeAll
      ? [{ id: "ALL", name: "All doctors", role: null, disabledReason: "" }]
      : [];
    const mapped = columns.map((c) => ({
      id: c.id,
      name: c.name,
      role: c.role || null,
      disabledReason: getDisabledReason ? getDisabledReason(c.id) : "",
    }));
    return [...base, ...mapped];
  }, [columns, includeAll, getDisabledReason]);

  const filtered = useMemo(() => {
    const v = query.trim().toLowerCase();
    if (!v) return items;
    return items.filter((it) => {
      const name = it.name.toLowerCase();
      return it.id === "ALL" ? name.startsWith(v) : name.includes(v);
    });
  }, [items, query]);

  useEffect(() => {
    if (!isOpen) {
      setQuery("");
      return;
    }
    const idx = items.findIndex((it) =>
      selectedId ? it.id === selectedId : it.id === "ALL"
    );
    setHighlightIdx(idx >= 0 ? idx : 0);
  }, [isOpen, items, selectedId]);

  useEffect(() => {
    if (!isOpen || !coords) return;
    const timer = setTimeout(() => inputRef.current?.focus(), 0);
    return () => clearTimeout(timer);
  }, [isOpen, coords]);

  if (!isOpen || !coords || typeof document === "undefined") return null;

  const stepHighlight = (delta: number) => {
    if (filtered.length === 0) return;
    let next = highlightIdx;
    for (let i = 0; i < filtered.length; i++) {
      next = (next + delta + filtered.length) % filtered.length;
      if (!filtered[next].disabledReason) break;
    }
    setHighlightIdx(next);
  };

  const commit = (id: string) => {
    onSelect(id === "ALL" ? null : id);
    onClose();
  };

  return createPortal(
    <div
      ref={containerRef}
      style={{
        left: coords.left,
        top: coords.top,
        bottom: coords.bottom,
        width: coords.width,
        maxHeight: coords.maxHeight,
      }}
      className="appt-v2-pop dd"
    >
      <div className="sr">
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setHighlightIdx(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              stepHighlight(1);
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              stepHighlight(-1);
            } else if (e.key === "Enter") {
              e.preventDefault();
              const item = filtered[highlightIdx];
              if (item && !item.disabledReason) {
                commit(item.id);
              }
            }
          }}
          placeholder="Search doctor"
          aria-label="Search doctor"
          autoComplete="off"
        />
        <button
          type="button"
          onClick={() => {
            onClose();
            anchorEl?.focus();
          }}
          aria-label="Close"
        >
          {"\u00d7"}
        </button>
      </div>

      <div className="ls" role="listbox">
        {filtered.length === 0 ? (
          <div className="em">No doctor found</div>
        ) : (
          filtered.map((it, idx) => {
            const isSelected = selectedId ? it.id === selectedId : it.id === "ALL";
            const isHighlighted = idx === highlightIdx;
            return (
              <button
                key={it.id}
                type="button"
                role="option"
                aria-selected={isSelected}
                disabled={!!it.disabledReason}
                onClick={() => commit(it.id)}
                className={`${isSelected ? "sel" : ""}${isHighlighted ? " hl" : ""}`.trim()}
              >
                <span>{it.name}</span>
                {it.disabledReason ? <small>{it.disabledReason}</small> : null}
              </button>
            );
          })
        )}
      </div>
    </div>,
    document.body
  );
}
