import { Moon, Sun } from "lucide-react"
import { useTheme } from "next-themes"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"

export function ModeToggle() {
  const { resolvedTheme, setTheme } = useTheme()
  const { t } = useTranslation()
  return (
    <Button variant="ghost" size="icon" className="theme-toggle"
      aria-label={t("app.toggleTheme")} title={t("app.toggleTheme")}
      onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}>
      <Moon aria-hidden="true" />
      <Sun aria-hidden="true" />
    </Button>
  )
}
