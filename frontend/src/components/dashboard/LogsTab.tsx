import { useTranslation } from "react-i18next";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { useLogs } from "@/hooks/useLogs";

export function LogsTab() {
  const { t } = useTranslation();
  const { data: logs } = useLogs();

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('logs.title')}</CardTitle>
        <CardDescription>
           {t('logs.description')}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="panel max-h-[65dvh] min-h-48 divide-y overflow-y-auto overscroll-contain px-4 font-mono text-xs leading-relaxed">
          {!logs || logs.length === 0 ? (
             <div className="py-4 text-muted-foreground">{t('logs.noLogs')}</div>
          ) : (
             logs.map((line, i) => (
               <div key={i} className="flex gap-4 py-2.5">
                 <span className="text-muted-foreground" aria-hidden="true">{i + 1}</span>
                 <span dir="ltr" className="whitespace-pre-wrap wrap-anywhere">{line}</span>
               </div>
             ))
          )}
        </div>
      </CardContent>
    </Card>
  );
}
