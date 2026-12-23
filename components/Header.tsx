"use client";

import { Show, SignInButton, UserButton } from "@clerk/nextjs";
import Link from "next/link";

export function Header() {
  return (
    <header className="border-b border-stone-200 bg-white">
      <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
        <Link href="/" className="text-lg font-semibold text-brand">
          LendLoop
        </Link>
        <nav className="flex items-center gap-3">
          <Show when="signed-in">
            <Link href="/dashboard" className="text-sm font-medium text-stone-700 hover:text-brand">
              Dashboard
            </Link>
            <UserButton />
          </Show>
          <Show when="signed-out">
            <SignInButton mode="modal" forceRedirectUrl="/dashboard">
              <button className="btn-primary">Sign in</button>
            </SignInButton>
          </Show>
        </nav>
      </div>
    </header>
  );
}
