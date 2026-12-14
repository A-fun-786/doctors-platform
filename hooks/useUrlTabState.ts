"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { subscribeTabPopstate } from "@/lib/historyStack";

export interface UseUrlTabStateOptions<T> {
  paramName: string;
  defaultValue: T;
  parse: (raw: string | null) => T;
  /** Return `null` to omit the query param (e.g., for the default/root tab). */
  serialize?: (value: T) => string | null;
  stateKey: string;
}

function buildUrlWithParam(paramName: string, serialized: string | null): string {
  const url = new URL(window.location.href);
  if (serialized === null) {
    url.searchParams.delete(paramName);
  } else {
    url.searchParams.set(paramName, serialized);
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * Syncs tab/wizard UI state with URL query parameters and `window.history`
 * without triggering Next.js route remounts, and restores state on non-overlay `popstate`.
 */
export function useUrlTabState<T>({
  paramName,
  defaultValue,
  parse,
  serialize,
  stateKey,
}: UseUrlTabStateOptions<T>): [T, (next: T) => void, (next: T) => void] {
  const [value, setValue] = useState<T>(defaultValue);
  const valueRef = useRef<T>(defaultValue);
  valueRef.current = value;

  const parseRef = useRef(parse);
  parseRef.current = parse;
  const serializeRef = useRef(serialize);
  serializeRef.current = serialize;

  const toSerialized = useCallback(
    (val: T): string | null => {
      if (serializeRef.current) {
        return serializeRef.current(val);
      }
      return val === defaultValue ? null : String(val);
    },
    [defaultValue]
  );

  useEffect(() => {
    if (typeof window === "undefined") return;

    const params = new URLSearchParams(window.location.search);
    const initial = parseRef.current(params.get(paramName));
    valueRef.current = initial;
    setValue(initial);

    const prevState =
      window.history.state && typeof window.history.state === "object"
        ? window.history.state
        : {};
    window.history.replaceState(
      { ...prevState, [stateKey]: initial },
      "",
      buildUrlWithParam(paramName, toSerialized(initial))
    );

    return subscribeTabPopstate((event) => {
      const stateObj = event.state as Record<string, unknown> | null;
      const fromState = stateObj && stateKey in stateObj ? String(stateObj[stateKey]) : null;
      const fromUrl = new URLSearchParams(window.location.search).get(paramName);
      const restored = parseRef.current(fromState ?? fromUrl);
      valueRef.current = restored;
      setValue(restored);
    });
  }, [paramName, stateKey, toSerialized]);

  const pushValue = useCallback(
    (next: T) => {
      if (next === valueRef.current) return;
      valueRef.current = next;
      setValue(next);
      if (typeof window === "undefined") return;
      const prevState =
        window.history.state && typeof window.history.state === "object"
          ? window.history.state
          : {};
      window.history.pushState(
        { ...prevState, [stateKey]: next },
        "",
        buildUrlWithParam(paramName, toSerialized(next))
      );
    },
    [paramName, stateKey, toSerialized]
  );

  const replaceValue = useCallback(
    (next: T) => {
      valueRef.current = next;
      setValue(next);
      if (typeof window === "undefined") return;
      const prevState =
        window.history.state && typeof window.history.state === "object"
          ? window.history.state
          : {};
      window.history.replaceState(
        { ...prevState, [stateKey]: next },
        "",
        buildUrlWithParam(paramName, toSerialized(next))
      );
    },
    [paramName, stateKey, toSerialized]
  );

  return [value, pushValue, replaceValue];
}
