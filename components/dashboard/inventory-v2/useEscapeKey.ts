import { useEffect } from "react";

export function useEscapeKey(
  active: boolean,
  disabled: boolean,
  onEscape: () => void
) {
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !disabled) onEscape();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, disabled, onEscape]);
}
