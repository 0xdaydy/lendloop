"use client";

import { Show, SignInButton } from "@clerk/nextjs";
import Link from "next/link";

export function SignInCta() {
  return (
    <>
      <Show when="signed-out">
        <SignInButton mode="modal" forceRedirectUrl="/dashboard">
          <button className="btn-primary px-5 py-2 text-base">Sign in to lend or borrow</button>
        </SignInButton>
      </Show>
      <Show when="signed-in">
        <Link href="/dashboard" className="btn-primary px-5 py-2 text-base">
          Go to your dashboard
        </Link>
      </Show>
    </>
  );
}
