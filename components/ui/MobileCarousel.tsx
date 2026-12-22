"use client";

import React, { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

export interface MobileCarouselProps {
  children: ReactNode;
  itemCount: number;
  ariaLabel: string;
  dotsAriaLabel: string;
  itemLabelPrefix: string;
  trackClassName?: string;
  snapAlign?: "center" | "start";
}

/**
 * Reusable mobile horizontal scroll-snap carousel with synchronized dot indicators.
 * Positions the scroll track `relative` so `card.offsetLeft` measures relative to `track`,
 * hides dot indicators automatically when all cards fit without scrolling (`maxScroll <= 0`),
 * and aligns active-dot detection with real snap stops for both `center` and `start` modes.
 */
export default function MobileCarousel({
  children,
  itemCount,
  ariaLabel,
  dotsAriaLabel,
  itemLabelPrefix,
  trackClassName = "flex overflow-x-auto snap-x snap-mandatory gap-3 no-scrollbar -mx-4 px-4 pb-1",
  snapAlign = "center",
}: MobileCarouselProps) {
  const safeItemCount = Math.max(0, itemCount);
  const trackRef = useRef<HTMLDivElement>(null);
  const programmaticScrollUntilRef = useRef(0);
  const [activeIndex, setActiveIndex] = useState(0);
  const [hasOverflow, setHasOverflow] = useState(safeItemCount > 1);

  const syncCarouselState = useCallback((ignoreProgrammaticLock = false) => {
    const track = trackRef.current;
    if (!track) return;
    const cards = Array.from(track.children) as HTMLElement[];
    if (cards.length <= 1) {
      setHasOverflow(false);
      setActiveIndex(0);
      return;
    }

    const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
    const overflowing = maxScroll > 1;
    setHasOverflow(overflowing);
    if (!overflowing) {
      setActiveIndex(0);
      return;
    }

    if (!ignoreProgrammaticLock && Date.now() < programmaticScrollUntilRef.current) {
      return;
    }

    if (snapAlign === "start") {
      if (track.scrollLeft >= maxScroll - 1) {
        setActiveIndex(cards.length - 1);
        return;
      }
      const baseOffset = cards[0].offsetLeft;
      let closestIdx = 0;
      let closestDist = Infinity;
      cards.forEach((card, idx) => {
        const stop = Math.min(maxScroll, Math.max(0, card.offsetLeft - baseOffset));
        const dist = Math.abs(track.scrollLeft - stop);
        if (dist < closestDist) {
          closestDist = dist;
          closestIdx = idx;
        }
      });
      setActiveIndex(closestIdx);
      return;
    }

    const trackCenter = track.scrollLeft + track.clientWidth / 2;
    let closestIdx = 0;
    let closestDist = Infinity;
    cards.forEach((card, idx) => {
      const cardCenter = card.offsetLeft + card.offsetWidth / 2;
      const dist = Math.abs(trackCenter - cardCenter);
      if (dist < closestDist) {
        closestDist = dist;
        closestIdx = idx;
      }
    });
    setActiveIndex(closestIdx);
  }, [snapAlign]);

  useEffect(() => {
    setActiveIndex((prev) =>
      safeItemCount === 0 ? 0 : Math.min(prev, safeItemCount - 1)
    );
  }, [safeItemCount]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;

    syncCarouselState(true);

    let scrollTimer: ReturnType<typeof setTimeout>;
    const handleScroll = () => {
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => syncCarouselState(false), 50);
    };

    const handleResize = () => syncCarouselState(true);

    track.addEventListener("scroll", handleScroll, { passive: true });

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(handleResize);
      resizeObserver.observe(track);
    } else if (typeof window !== "undefined") {
      window.addEventListener("resize", handleResize);
    }

    return () => {
      clearTimeout(scrollTimer);
      track.removeEventListener("scroll", handleScroll);
      if (resizeObserver) {
        resizeObserver.disconnect();
      } else if (typeof window !== "undefined") {
        window.removeEventListener("resize", handleResize);
      }
    };
  }, [safeItemCount, syncCarouselState]);

  const goTo = (index: number) => {
    const track = trackRef.current;
    if (!track) return;
    const cards = Array.from(track.children) as HTMLElement[];
    const targetIdx = Math.max(0, Math.min(cards.length - 1, index));
    const card = cards[targetIdx];
    if (!card) return;

    const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
    const baseOffset = cards[0].offsetLeft;
    programmaticScrollUntilRef.current = Date.now() + 400;
    if (typeof track.scrollTo === "function") {
      const targetLeft =
        snapAlign === "start"
          ? Math.min(maxScroll, Math.max(0, card.offsetLeft - baseOffset))
          : Math.min(
              maxScroll,
              Math.max(0, card.offsetLeft - (track.clientWidth - card.offsetWidth) / 2)
            );
      track.scrollTo({ left: targetLeft, behavior: "smooth" });
    } else {
      card.scrollIntoView({
        behavior: "smooth",
        inline: snapAlign === "start" ? "start" : "center",
        block: "nearest",
      });
    }
    setActiveIndex(targetIdx);
  };

  const resolvedTrackClass = trackClassName.split(/\s+/).includes("relative")
    ? trackClassName
    : `relative ${trackClassName}`;

  return (
    <div className="flex flex-col gap-3 min-w-0">
      <div
        ref={trackRef}
        role="region"
        aria-label={ariaLabel}
        className={resolvedTrackClass}
      >
        {children}
      </div>

      {hasOverflow && safeItemCount > 1 && (
        <div
          className="flex items-center justify-center gap-2"
          role="group"
          aria-label={dotsAriaLabel}
        >
          {Array.from({ length: safeItemCount }).map((_, idx) => {
            const active = idx === activeIndex;
            return (
              <button
                key={idx}
                type="button"
                onClick={() => goTo(idx)}
                aria-label={`${itemLabelPrefix} ${idx + 1}`}
                aria-current={active ? "true" : undefined}
                className={`h-2 rounded-full transition-all duration-150 ease-out cursor-pointer ${
                  active ? "w-6 bg-brand-700" : "w-2 bg-hospital-border"
                }`}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}
