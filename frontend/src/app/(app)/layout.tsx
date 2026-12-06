import { Suspense } from "react";
import { Sidebar, SidebarFrame } from "@/components/shell/sidebar";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <Suspense fallback={<SidebarFrame>{null}</SidebarFrame>}>
        <Sidebar />
      </Suspense>
      <main className="min-w-0 flex-1 px-5 py-8 md:px-10">
        <div className="mx-auto flex max-w-[1120px] flex-col gap-7">{children}</div>
      </main>
    </div>
  );
}
