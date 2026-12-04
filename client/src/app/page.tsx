"use client";

import Link from "next/link";
import { useState } from "react";

import { Brand } from "@/components/auth/brand";
import { errorMessage } from "@/lib/api/auth";
import { useAuth } from "@/lib/session/auth-context";

export default function Home() {
  const { user, status, isAuthenticated, logout } = useAuth();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);

  async function handleSignOut() {
    setSigningOut(true);
    setSignOutError(null);

    try {
      await logout();
    } catch (error) {
      setSignOutError(errorMessage(error));
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <main className="flex flex-1 flex-col bg-zinc-50 dark:bg-black">
      <section className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center px-6 py-16">
        <Brand />

        <h1 className="mt-6 max-w-3xl text-4xl font-bold tracking-tight text-zinc-900 sm:text-5xl dark:text-zinc-50">
          Your next journey starts with PathWay.
        </h1>

        <p className="mt-4 max-w-2xl text-base text-zinc-600 sm:text-lg dark:text-zinc-400">
          Search routes, reserve your seat, and keep every ticket confirmation
          in one place.
        </p>

        <div className="mt-10 rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          {status === "loading" ? (
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              Checking your session…
            </p>
          ) : isAuthenticated ? (
            <div className="space-y-4">
              <div>
                <p className="text-sm text-zinc-600 dark:text-zinc-400">
                  Signed in as
                </p>
                <p className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
                  {user?.displayName}
                </p>
                <p className="text-sm text-zinc-500 dark:text-zinc-400">
                  {user?.email} · {user?.role}
                </p>
              </div>

              {signOutError !== null ? (
                <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                  {signOutError}
                </p>
              ) : null}

              <button
                type="button"
                onClick={handleSignOut}
                disabled={signingOut || status !== "authenticated"}
                className="rounded-lg border border-zinc-300 px-4 py-2 text-sm font-medium text-zinc-800 transition hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-60 dark:border-zinc-700 dark:text-zinc-100 dark:hover:bg-zinc-800"
              >
                {signingOut ? "Signing out…" : "Sign out"}
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <div>
                <p className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
                  Ready to get started?
                </p>
                <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
                  Sign in to continue, or create a passenger account.
                </p>
              </div>

              <div className="flex flex-col gap-3 sm:flex-row">
                <Link
                  href="/login"
                  className="inline-flex justify-center rounded-lg bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-800"
                >
                  Sign in
                </Link>
                <Link
                  href="/register"
                  className="inline-flex justify-center rounded-lg border border-zinc-300 px-5 py-2.5 text-sm font-medium text-zinc-800 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-100 dark:hover:bg-zinc-800"
                >
                  Create account
                </Link>
              </div>
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
