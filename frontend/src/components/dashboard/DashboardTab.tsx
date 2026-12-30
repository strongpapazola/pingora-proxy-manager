import { useState } from "react";
import { ArrowRight, ChartNoAxesCombined } from "lucide-react";
import { useTranslation } from "react-i18next";
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import { Button } from "@/components/ui/button";
import { useRealtimeStats, useHistoryStats, type HistoryStat } from "@/hooks/useStats";

function formatBytes(bytes: number, locale?: string) {
  const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
  let unit = 0;
  while (bytes >= 1024 && unit < units.length - 1) {
    bytes /= 1024;
    unit++;
  }
  return `${bytes.toLocaleString(locale, { maximumFractionDigits: 2 })} ${units[unit]}`;
}

function LiveStats() {
  const { t, i18n } = useTranslation();
  const { data, isError, isPaused } = useRealtimeStats();
  const locale = i18n.resolvedLanguage;
  const available = data && !isError && !isPaused;
  const errors = data && data.status_4xx + data.status_5xx;
  const metrics = [
    { label: t("dashboard.totalRequests"), value: data?.requests.toLocaleString(locale) },
    { label: t("dashboard.dataTransfer"), value: data && formatBytes(data.bytes, locale) },
    { label: t("dashboard.successfulResponses"), value: data?.status_2xx.toLocaleString(locale), color: "text-success" },
    { label: t("dashboard.errors"), value: errors?.toLocaleString(locale), color: errors ? "text-destructive" : "" },
  ];

  return (
    <section aria-labelledby="live-heading">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 id="live-heading" className="flex items-center gap-2 font-bold">
          <span className={`status-dot ${available ? "text-success" : "text-muted-foreground"}`} />
          {t("dashboard.live")}
        </h2>
        <span className="text-xs text-muted-foreground">
          {t(available ? "dashboard.currentWindow" : isError || isPaused ? "dashboard.unavailable" : "common.loading")}
        </span>
      </div>
      <dl className="metrics">
        {metrics.map(({ label, value, color }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className={available ? color : undefined}>{available ? value : "—"}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

// The server omits idle minutes. Don't draw a line across a gap in the samples.
function trafficSeries(history: HistoryStat[]) {
  const series: { timestamp: number; requests: number | null }[] = [];
  for (const point of history) {
    const previous = series.at(-1);
    if (previous && point.timestamp - previous.timestamp > 90) {
      series.push({ timestamp: previous.timestamp + 60, requests: null });
    }
    series.push({ timestamp: point.timestamp, requests: point.total_requests });
  }
  return series;
}

function TrafficHistory() {
  const { t, i18n } = useTranslation();
  const [hours, setHours] = useState(24);
  const { data, dataUpdatedAt, isLoading, isError, isPaused } = useHistoryStats(hours);
  const locale = i18n.resolvedLanguage;
  const end = Math.floor(dataUpdatedAt / 1000);
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const formatTime = (ts: number) => time.format(ts * 1000);
  const compact = new Intl.NumberFormat(locale, { notation: "compact" });
  const series = trafficSeries(data ?? []);
  const totals = data?.reduce((sum, item) => ({
    requests: sum.requests + item.total_requests,
    bytes: sum.bytes + item.total_bytes,
    peak: Math.max(sum.peak, item.total_requests),
  }), { requests: 0, bytes: 0, peak: 0 });

  return (
    <section className="panel" aria-labelledby="history-heading">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-6">
        <div>
          <h2 id="history-heading" className="text-lg font-bold tracking-tight">{t("dashboard.trafficOverview")}</h2>
          <p className="mt-1 flex items-center gap-2 text-sm text-muted-foreground">
            <span className="h-0.5 w-4 bg-signal" />{t("dashboard.requestsPerMinute")}
          </p>
        </div>
        <div className="period-picker" role="group" aria-label={t("dashboard.period")}>
          {[1, 6, 24].map(h => (
            <button type="button" key={h} aria-pressed={hours === h} onClick={() => setHours(h)}>
              {t("dashboard.hours", { count: h })}
            </button>
          ))}
        </div>
      </div>
      <div className="traffic-chart" dir="ltr">
        {data?.length ? (
          <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 300, height: 210 }}>
            <AreaChart data={series} margin={{ top: 8, right: 24, left: 0, bottom: 4 }}>
              <defs>
                <linearGradient id="trafficGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--signal)" stopOpacity={0.28} />
                  <stop offset="100%" stopColor="var(--signal)" stopOpacity={0.015} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="var(--border)" strokeDasharray="3 4" vertical={false} />
              <XAxis dataKey="timestamp" type="number" domain={[end - hours * 3600, end]}
                tickFormatter={formatTime} tickLine={false} axisLine={false} minTickGap={30} tickMargin={10} />
              <YAxis allowDecimals={false} tickFormatter={value => compact.format(value)} width={50}
                tickLine={false} axisLine={false} />
              <Tooltip labelFormatter={value => formatTime(Number(value))} isAnimationActive={false}
                contentStyle={{ background: "var(--popover)", borderColor: "var(--border)", borderRadius: 8 }}
                itemStyle={{ color: "var(--foreground)" }} />
              <Area type="linear" dataKey="requests" name={t("dashboard.totalRequests")}
                stroke="var(--signal)" strokeWidth={2} fill="url(#trafficGradient)" isAnimationActive={false}
                dot={data.length < 60 || series.length > data.length ? { r: 1.5, strokeWidth: 0, fill: "var(--signal)" } : false} />
            </AreaChart>
          </ResponsiveContainer>
        ) : (
          <div className="grid h-full place-content-center justify-items-center gap-3 px-4 text-center text-sm text-muted-foreground" role="status">
            <ChartNoAxesCombined className="size-7" />
            {t(isLoading ? "common.loading" : isError || isPaused ? "dashboard.unavailable" : "dashboard.noHistory")}
          </div>
        )}
      </div>
      {data && data.length > 0 && totals && (
        <dl className="traffic-totals">
          <div><dt>{t("dashboard.totalRequests")}</dt><dd>{totals.requests.toLocaleString(locale)}</dd></div>
          <div><dt>{t("dashboard.peak")}</dt><dd>{totals.peak.toLocaleString(locale)}</dd></div>
          <div><dt>{t("dashboard.dataTransfer")}</dt><dd>{formatBytes(totals.bytes, locale)}</dd></div>
        </dl>
      )}
    </section>
  );
}

export function DashboardTab({ onOpenHosts }: { onOpenHosts: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="space-y-7 sm:space-y-9">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="page-title">{t("tabs.dashboard")}</h1>
        <Button variant="outline" className="pe-3.5 max-sm:px-2.5" onClick={onOpenHosts}>
          {t("hosts.title")}<ArrowRight className="rtl:rotate-180" />
        </Button>
      </div>
      <LiveStats />
      <TrafficHistory />
    </div>
  );
}
