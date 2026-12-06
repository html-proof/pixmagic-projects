"use client";
import { useEffect, useState } from "react";
import { liveStatus, LIVE_STATUS_EVENT, type LiveStatus } from "@/lib/live";

/** A drop shorter than this says nothing: a stream's planned end and reopening takes a second or two. */
const QUIET_MS = 8_000;

/**
 * Says so when the page can't hear about changes (docs/live-updates.md): offline, or the live
 * stream dropped and is reconnecting. What's on screen then may be out of date, and is never
 * passed off as current; once the stream is back every figure is checked again by itself.
 */
export function LiveIndicator({ workspaceId }: { workspaceId: string }) {
  const [state, setState] = useState<{ status: LiveStatus; since: number } | null>(() => (typeof window === "undefined" ? null : liveStatus(workspaceId)));
  const [offline, setOffline] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setState(liveStatus(workspaceId));
    const onStatus = (e: Event) => {
      const d = (e as CustomEvent<{ workspaceId: string; status: LiveStatus; since: number }>).detail;
      if (d.workspaceId === workspaceId) setState({ status: d.status, since: d.since });
    };
    const net = () => setOffline(navigator.onLine === false);
    net();
    window.addEventListener(LIVE_STATUS_EVENT, onStatus);
    window.addEventListener("online", net);
    window.addEventListener("offline", net);
    const t = window.setInterval(() => setNow(Date.now()), 2_000);
    return () => {
      window.removeEventListener(LIVE_STATUS_EVENT, onStatus);
      window.removeEventListener("online", net);
      window.removeEventListener("offline", net);
      window.clearInterval(t);
    };
  }, [workspaceId]);
  const reconnecting = state?.status === "reconnecting" && now - state.since > QUIET_MS;
  if (!offline && !reconnecting) return null;
  return (
    <div role="status" className="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-4 print:hidden">
      <p className="pointer-events-auto rounded-full bg-surface px-4 py-2 text-sm text-muted shadow-lg ring-1 ring-black/10">
        <span aria-hidden className="mr-2 inline-block h-2 w-2 rounded-full bg-amber-500 align-middle" />
        {offline ? "You're offline. Figures may be out of date; they update once you're back." : "Reconnecting… Figures may be out of date; they update once the connection is back."}
      </p>
    </div>
  );
}
