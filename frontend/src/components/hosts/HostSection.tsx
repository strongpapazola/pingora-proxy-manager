import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

type Props = {
  title: string;
  icon: LucideIcon;
  children: ReactNode;
  className?: string;
};

export function HostSection({ title, icon: Icon, children, className }: Props) {
  return (
    <section className={cn("min-w-0 space-y-4 border-t pt-4", className)}>
      <h3 className="flex items-center gap-2 text-base font-bold tracking-tight">
        <Icon className="size-4 shrink-0 text-muted-foreground" />
        {title}
      </h3>
      {children}
    </section>
  );
}
