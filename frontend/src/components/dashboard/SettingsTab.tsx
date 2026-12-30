import { useState, useEffect, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { RefreshCw, Save } from "lucide-react";
import { api } from "@/lib/api";
import i18n from "@/i18n";

export function SettingsTab() {
  const { t } = useTranslation();
  const [html, setHtml] = useState("");
  const [loading, setLoading] = useState(true);

  const fetchErrorPage = useCallback(async (signal?: AbortSignal) => {
    try {
      const content = await api.request("/settings/error-page", { signal });
      if (!signal?.aborted) setHtml(content || "");
    } catch {
      if (!signal?.aborted) toast.error(i18n.t("settings.loadError"));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void fetchErrorPage(controller.signal);
    return () => controller.abort();
  }, [fetchErrorPage]);

  const handleReset = () => {
    setLoading(true);
    void fetchErrorPage();
  };

  const handleSave = async () => {
    setLoading(true);
    try {
      await api.request("/settings/error-page", {
        method: "POST",
        body: JSON.stringify({ html }),
      });
      toast.success(t('settings.updateSuccess'));
    } catch {
      toast.error(t('settings.updateError'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle>{t('settings.title')}</CardTitle>
          <CardDescription>
            {t('settings.description')}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4">
            <label htmlFor="error-page" className="text-sm font-bold">{t("settings.errorPage")}</label>
            <Textarea
              id="error-page"
              className="min-h-[45dvh] bg-card p-4 font-mono leading-relaxed"
              value={html}
              disabled={loading}
              onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setHtml(e.target.value)} 
              placeholder="<html>...</html>"
            />
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" onClick={handleReset} disabled={loading}>
                <RefreshCw className={`h-4 w-4 ${loading ? 'motion-safe:animate-spin' : ''}`} />
                {t('settings.reset')}
              </Button>
              <Button onClick={handleSave} disabled={loading}>
                <Save className="h-4 w-4" />
                {t('settings.save')}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
