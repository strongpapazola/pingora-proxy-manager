import { LogOut } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import type { User } from "@/hooks/useUsers";

export function UserNav({ user, onLogout }: { user?: User | null; onLogout: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="mt-auto flex items-center gap-3 border-t px-1 pt-4">
      {user && (
        <>
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-foreground text-sm font-bold uppercase text-background" aria-hidden="true">
            {Array.from(user.username)[0]}
          </span>
          <div className="min-w-0 text-sm font-bold wrap-anywhere">
            {user.username}
            <p className="text-xs font-medium text-muted-foreground">{t("users." + user.role)}</p>
          </div>
        </>
      )}
      <Button variant="ghost" size="icon" className="ms-auto shrink-0" onClick={onLogout}
        aria-label={t("app.logout")} title={t("app.logout")}>
        <LogOut className="rtl:rotate-180" />
      </Button>
    </div>
  );
}
