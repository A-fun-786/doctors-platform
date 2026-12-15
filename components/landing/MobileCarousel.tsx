"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

interface MobileCarouselProps {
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
  const trackRef = useRef<HTMLDivElement>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;

    let scrollTimer: ReturnType<typeof setTimeout>;
    const handleScroll = () => {
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => {
        const cards = Array.from(track.children) as HTMLElement[];
        if (!cards.length) return;
        if (snapAlign === "start") {
          const maxScroll = track.scrollWidth - track.clientWidth;
          if (maxScroll <= 0 || cards.length <= 1) {
            setActiveIndex(0);
            return;
          }
          const progress = Math.min(1, Math.max(0, track.scrollLeft / maxScroll));
          setActiveIndex(Math.round(progress * (cards.length - 1)));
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
      }, 50);
    };

    track.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      clearTimeout(scrollTimer);
      track.removeEventListener("scroll", handleScroll);
    };
  }, [itemCount, snapAlign]);

  const goTo = (index: number) => {
    const track = trackRef.current;
    if (!track) return;
    const cards = Array.from(track.children) as HTMLElement[];
    const targetIdx = Math.max(0, Math.min(cards.length - 1, index));
    const card = cards[targetIdx];
    if (!card) return;
    const inlineAlign: ScrollLogicalPosition =
      snapAlign === "start"
        ? targetIdx === 0
          ? "start"
          : targetIdx === cards.length - 1
          ? "end"
          : "center"
        : "center";
    card.scrollIntoView({ behavior: "smooth", inline: inlineAlign, block: "nearest" });
    setActiveIndex(targetIdx);
  };

  return (
    <div className="flex flex-col gap-3 min-w-0">
      <div
        ref={trackRef}
        role="region"
        aria-label={ariaLabel}
        className={trackClassName}
      >
        {children}
      </div>

      <div
        className="flex items-center justify-center gap-2"
        role="group"
        aria-label={dotsAriaLabel}
      >
        {Array.from({ length: itemCount }).map((_, idx) => {
          const active = idx === activeIndex;
          return (
            <button
              key={idx}
              type="button"
              onClick={() => goTo(idx)}
              aria-label={`${itemLabelPrefix} ${idx + 1}`}
              aria-current={active ? "true" : undefined}
              className={`h-2 rounded-full transition-all duration-150 ease-out ${
                active ? "w-6 bg-brand-700" : "w-2 bg-hospital-border"
              }`}
            />
          );
        })}
      </div>
    </div>
  );
}
