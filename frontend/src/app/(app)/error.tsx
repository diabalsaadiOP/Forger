"use client";

import { Button } from "@/components/ui/button";

// Safety net for anything a page did not handle: the sidebar stays, the page offers a retry.
export default function ErrorBoundary({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div role="alert" className="mx-auto flex max-w-md flex-col items-center gap-3 px-5 py-24 text-center">
      <h1 className="m-0 text-[26px] font-semibold">Something went wrong</h1>
      <p className="m-0 text-muted">The page could not be shown. Nothing was lost; try again.</p>
      <Button onClick={reset} className="mt-2">
        Try again
      </Button>
    </div>
  );
}
