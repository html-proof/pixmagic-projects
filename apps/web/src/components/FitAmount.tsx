"use client";
import { useLayoutEffect, useRef, type HTMLAttributes, type ReactNode } from "react";

/** The smallest a figure is shrunk to before it wraps onto a second line instead. */
const MIN_PX = 12;

/**
 * A figure that is always shown whole, never cut short with an ellipsis: at its usual size when it
 * fits, made smaller just enough to fit its tile on one line when it doesn't (A$36,879,978.45 in a
 * narrow tile), and wrapped onto another line only when even the smallest size is too wide.
 */
export function FitAmount({ as: Tag = "p", className = "", children, ...rest }: { as?: "p" | "span" | "dd"; className?: string; children: ReactNode } & HTMLAttributes<HTMLElement>) {
  const ref = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fits = () => el.scrollWidth <= el.clientWidth + 0.5;
    let lastWidth = -1;
    const fit = (force = false) => {
      // Only a change of the room it has (or of the figure) means fitting again: a smaller font changes
      // the height, which the observer reports too.
      if (!force && el.clientWidth === lastWidth) return;
      lastWidth = el.clientWidth;
      el.style.fontSize = "";
      el.style.whiteSpace = "";
      if (el.clientWidth === 0 || fits()) return;
      let size = Math.max(MIN_PX, Math.floor((parseFloat(getComputedStyle(el).fontSize) * el.clientWidth * 10) / el.scrollWidth) / 10);
      el.style.fontSize = `${size}px`;
      while (!fits() && size > MIN_PX) {
        size = Math.max(MIN_PX, size - 1);
        el.style.fontSize = `${size}px`;
      }
      if (!fits()) el.style.whiteSpace = "normal";
    };
    fit(true);
    const observer = new ResizeObserver(() => fit());
    observer.observe(el);
    // The web font is wider or narrower than the fallback it replaces.
    void document.fonts?.ready.then(() => fit(true));
    return () => observer.disconnect();
  }, [children]);

  return (
    <Tag
      ref={ref as never}
      className={`min-w-0 overflow-hidden whitespace-nowrap [overflow-wrap:anywhere] ${className}`}
      {...rest}
    >
      {children}
    </Tag>
  );
}
