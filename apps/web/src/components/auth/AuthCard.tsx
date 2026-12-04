"use client";
import Link from "next/link";
import { ArrowRight, Loader2 } from "lucide-react";
import { useState, type ButtonHTMLAttributes, type FocusEvent, type ReactNode } from "react";
import { isEmailAddress } from "@app/shared/auth";
import { BrandMark } from "@/components/Brand";

/**
 * The account pages' card: brand, heading and the form on a raised white card over soft curves of
 * the brand colours. The same Support and Privacy links as AuthShell sit at its foot.
 */
export function AuthCard({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) {
  return (
    <main className="relative isolate flex min-h-screen items-start justify-center px-4 py-8 sm:items-center sm:py-12">
      <div aria-hidden className="auth-backdrop" />
      <div className="auth-card w-full max-w-[32rem] px-6 py-8 sm:px-12 sm:py-10">
        <Link prefetch={false} href="/" className="inline-flex items-center gap-2.5 rounded-md text-xl font-semibold text-text focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none">
          <BrandMark />
          bizinsights
        </Link>
        <h1 className="mt-7 text-[1.75rem] leading-tight font-bold tracking-tight text-text sm:text-[2rem]">{title}</h1>
        {subtitle && <p className="mt-2 text-base leading-relaxed text-muted">{subtitle}</p>}
        <div className="mt-6 space-y-6">{children}</div>
        <p className="mt-8 border-t border-border pt-6 text-center text-sm text-muted">
          <Link prefetch={false} className="hover:text-text hover:underline" href="/support">
            Support
          </Link>
          <span aria-hidden className="mx-2">
            ·
          </span>
          <Link prefetch={false} className="hover:text-text hover:underline" href="/privacy">
            Privacy
          </Link>
        </p>
      </div>
    </main>
  );
}

/** What's wrong with an email address as typed, in plain words; null when it looks right. */
export function emailProblem(email: string): string | null {
  if (!email.trim()) return "Enter your email address.";
  return isEmailAddress(email) ? null : "Enter a valid email address.";
}

/** The card's main button: an arrow that nudges over on hover; a spinner and `busyLabel` while it works. */
export function AuthSubmit({
  busy = false,
  busyLabel,
  children,
  className = "",
  disabled,
  ...button
}: { busy?: boolean; busyLabel?: string; children: ReactNode } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button className={`btn-cta group ${className}`} disabled={busy || disabled} {...button}>
      {busy ? (
        <>
          <Loader2 aria-hidden className="size-5 animate-spin" />
          {busyLabel ?? children}
        </>
      ) : (
        <>
          {children}
          <ArrowRight aria-hidden className="size-5 transition-transform group-hover:translate-x-0.5" strokeWidth={2.2} />
        </>
      )}
    </button>
  );
}

/**
 * When a form's problems show: a field's once the user leaves it with something in it, and every
 * field's once they try to submit; from then on each follows what they type. `errors` is keyed by
 * input id, in form order, so a refused submit can put focus on the first problem.
 */
export function useFieldErrors(errors: Record<string, string | null | undefined>) {
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [submitted, setSubmitted] = useState(false);
  const first = Object.keys(errors).find((id) => errors[id]);
  const touch = (id: string) => setLeft((l) => (l.has(id) ? l : new Set(l).add(id)));
  return {
    /** This field's problem, if it should show now. */
    error: (id: string) => (submitted || left.has(id) ? (errors[id] ?? undefined) : undefined),
    /** For onBlur: start showing the field's problem if something was typed into it. */
    leave: (e: FocusEvent<HTMLInputElement>) => {
      if (e.target.value) touch(e.target.id);
    },
    /** Start showing a field's problem now (a checkbox, as soon as it's changed). */
    touch,
    /** A submit was refused and something is still wrong: worth a word at the top of the card. */
    invalid: submitted && !!first,
    /** On submit: true when the form is good to send; otherwise every problem shows and focus goes to the first. */
    submit: () => {
      setSubmitted(true);
      if (first) document.getElementById(first)?.focus();
      return !first;
    },
    /** Forget it all (the form was swapped for another). */
    reset: () => {
      setLeft(new Set());
      setSubmitted(false);
    },
  };
}
