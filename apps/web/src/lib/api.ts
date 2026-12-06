"use client";
// Compatibility facade: all callers share one transport and one ApiError class.
export * from "./apiClient";
export { useApi, useLiveApi, keepRetrying, LIVE_DATA_CHANGED_EVENT, liveDataChanged, joinLiveChannel } from "@/hooks/useApi";
export { fmtMoney, fmtPct, fmtNum } from "./format";
