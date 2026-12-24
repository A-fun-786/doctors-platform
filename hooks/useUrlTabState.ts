"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { subscribeTabPopstate } from "@/lib/historyStack";

export interface UrlTabClearParam {
  paramName: string;
  stateKey?: string;
}

export interface UseUrlTabStateOptions<T> {
  paramName: string;
  defaultValue: T;
  parse: (raw: string | null) => T;
  /** Return `null` to omit the query param (e.g., for the default/root tab). */
  serialize?: (value: T) => string | null;
  stateKey: string;
  /** Optional sibling params/state keys to clear whenever this tab changes to a matching value. */
  clearParamsWhen?: (value: T) => UrlTabClearParam[];
}

function buildUrlWithParam(
  paramName: string,
  serialized: string | null,
  extraClearParams: string[] = []
): string {
  const url = new URL(window.location.href);
  if (serialized === null) {
    url.searchParams.delete(paramName);
  } else {
    url.searchParams.set(paramName, serialized);
  }
  for (const extraParam of extraClearParams) {
    url.searchParams.delete(extraParam);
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
  clearParamsWhen,
}: UseUrlTabStateOptions<T>): [T, (next: T) => void, (next: T) => void] {
  const [value, setValue] = useState<T>(defaultValue);
  const valueRef = useRef<T>(defaultValue);
  valueRef.current = value;

  const parseRef = useRef(parse);
  parseRef.current = parse;
  const serializeRef = useRef(serialize);
  serializeRef.current = serialize;
  const clearParamsWhenRef = useRef(clearParamsWhen);
  clearParamsWhenRef.current = clearParamsWhen;

  const toSerialized = useCallback(
    (val: T): string | null => {
      if (serializeRef.current) {
        return serializeRef.current(val);
      }
      return val === defaultValue ? null : String(val);
    },
    [defaultValue]
  );

  const buildNextStateAndUrl = useCallback(
    (prevState: Record<string, unknown>, next: T): [Record<string, unknown>, string] => {
      const clears = clearParamsWhenRef.current ? clearParamsWhenRef.current(next) : [];
      const nextState: Record<string, unknown> = { ...prevState, [stateKey]: next };
      const extraClearParams: string[] = [];
      for (const item of clears) {
        extraClearParams.push(item.paramName);
        if (item.stateKey) {
          nextState[item.stateKey] = null;
        }
      }
      return [
        nextState,
        buildUrlWithParam(paramName, toSerialized(next), extraClearParams),
      ];
    },
    [paramName, stateKey, toSerialized]
  );

  useEffect(() => {
    if (typeof window === "undefined") return;

    const params = new URLSearchParams(window.location.search);
    const initial = parseRef.current(params.get(paramName));
    valueRef.current = initial;
    setValue(initial);

    const prevState =
      window.history.state && typeof window.history.state === "object"
        ? (window.history.state as Record<string, unknown>)
        : {};
    const [nextState, nextUrl] = buildNextStateAndUrl(prevState, initial);
    window.history.replaceState(nextState, "", nextUrl);

    return subscribeTabPopstate((event) => {
      const stateObj = event.state as Record<string, unknown> | null;
      const fromState = stateObj && stateKey in stateObj ? String(stateObj[stateKey]) : null;
      const fromUrl = new URLSearchParams(window.location.search).get(paramName);
      const restored = parseRef.current(fromState ?? fromUrl);
      valueRef.current = restored;
      setValue(restored);
    });
  }, [buildNextStateAndUrl, paramName, stateKey]);

  const pushValue = useCallback(
    (next: T) => {
      if (next === valueRef.current) return;
      valueRef.current = next;
      setValue(next);
      if (typeof window === "undefined") return;
      const prevState =
        window.history.state && typeof window.history.state === "object"
          ? (window.history.state as Record<string, unknown>)
          : {};
      const [nextState, nextUrl] = buildNextStateAndUrl(prevState, next);
      window.history.pushState(nextState, "", nextUrl);
    },
    [buildNextStateAndUrl]
  );

  const replaceValue = useCallback(
    (next: T) => {
      valueRef.current = next;
      setValue(next);
      if (typeof window === "undefined") return;
      const prevState =
        window.history.state && typeof window.history.state === "object"
          ? (window.history.state as Record<string, unknown>)
          : {};
      const [nextState, nextUrl] = buildNextStateAndUrl(prevState, next);
      window.history.replaceState(nextState, "", nextUrl);
    },
    [buildNextStateAndUrl]
  );

  return [value, pushValue, replaceValue];
}
