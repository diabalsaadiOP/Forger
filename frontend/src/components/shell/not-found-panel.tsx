import Link from "next/link";
import { buttonClasses } from "@/components/ui/button";

/** Shown for an unknown project, run or URL. Uses the theme tokens, unlike Next's built-in white 404 page. */
export function NotFoundPanel() {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-5 py-24 text-center">
      <h1 className="m-0 text-[26px] font-semibold">Not found</h1>
      <p className="m-0 text-muted">That page or project does not exist, or it belongs to another team.</p>
      <Link href="/projects" className={buttonClasses("primary", "mt-2")}>
        Back to projects
      </Link>
    </div>
  );
}
