import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, RefreshCw } from "lucide-react";
import { Badge } from "#components/ui/badge.tsx";
import { Button } from "#components/ui/button.tsx";
import { EntityList, EntityRow } from "#components/product/entity-list.tsx";
import { FormError } from "#components/product/form-error.tsx";
import { formatErrorMessage } from "#platform/api/errors.ts";
import { getHealthReport, healthReportQueryKey } from "#platform/api/health.ts";
import type {
  HealthCheckSeverity,
  HealthReportCheck,
  HealthReportResponse,
} from "#platform/api/types.ts";

export function healthSeverityTone(
  severity: HealthCheckSeverity,
): "success" | "warning" | "danger" {
  if (severity === "error") return "danger";
  if (severity === "warning") return "warning";
  return "success";
}

export function healthSeverityLabel(severity: HealthCheckSeverity): string {
  if (severity === "error") return "异常";
  if (severity === "warning") return "提醒";
  return "正常";
}

export function healthReportSummaryTone(
  report: HealthReportResponse,
): "success" | "warning" | "danger" {
  if (report.summary.error > 0 || !report.ok) return "danger";
  if (report.summary.warning > 0) return "warning";
  return "success";
}

export function healthReportSummaryLabel(report: HealthReportResponse): string {
  if (report.summary.error > 0 || !report.ok) return `${report.summary.error} 项异常`;
  if (report.summary.warning > 0) return `${report.summary.warning} 项提醒`;
  return "全部正常";
}

export function healthReportIssues(report: HealthReportResponse): HealthReportCheck[] {
  return report.checks.filter((check) => check.severity !== "ok");
}

export function formatHealthReportTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export function HealthCheckPanel() {
  const query = useQuery({
    queryKey: healthReportQueryKey(),
    queryFn: getHealthReport,
    staleTime: 15_000,
    refetchOnWindowFocus: false,
  });
  const report = query.data;
  const issues = report ? healthReportIssues(report) : [];
  const checking = query.isFetching;

  return (
    <EntityList
      title="运行体检"
      description="一键检查运行时、数据库、存储、连接凭证、模型能力、数据源与代理配置；发现异常时会给出处理建议。"
      action={
        <Button
          size="sm"
          variant="secondary"
          loading={checking && !query.isLoading}
          aria-label="重新进行运行体检"
          onClick={() => void query.refetch()}
        >
          {!checking ? <RefreshCw className="size-3.5" /> : null}
          {checking ? "检查中…" : "重新检查"}
        </Button>
      }
      empty={false}
    >
      {query.isLoading ? (
        <div className="grid gap-2 px-4 py-5 sm:px-5" aria-busy="true">
          <div className="h-4 w-48 animate-pulse rounded bg-[var(--surface-2)]" />
          <div className="h-3 w-72 animate-pulse rounded bg-[var(--surface-2)]" />
        </div>
      ) : query.error ? (
        <div className="px-4 py-4 sm:px-5">
          <FormError error={new Error(formatErrorMessage(query.error))} />
        </div>
      ) : report ? (
        <>
          <div
            className="flex flex-wrap items-center gap-2 px-4 py-3 text-xs text-[var(--muted-strong)] sm:px-5"
            aria-live="polite"
          >
            <Badge tone={healthReportSummaryTone(report)}>{healthReportSummaryLabel(report)}</Badge>
            <span>
              共 {report.summary.total} 项检查 · 正常 {report.summary.ok} · 提醒{" "}
              {report.summary.warning} · 异常 {report.summary.error}
            </span>
            <span className="text-[var(--muted)]">
              生成于 {formatHealthReportTime(report.generatedAt)}
            </span>
          </div>
          {issues.length === 0 ? (
            <div className="flex items-center gap-2 px-4 py-4 text-sm text-[var(--muted-strong)] sm:px-5">
              <CheckCircle2 className="size-4 shrink-0 text-[var(--success)]" />
              所有检查均已通过，当前工作区运行正常。
            </div>
          ) : (
            issues.map((check) => (
              <EntityRow
                key={check.id}
                title={check.title}
                description={`${check.detail}${check.suggestion ? ` 处理建议：${check.suggestion}` : ""}`}
                meta={
                  <Badge tone={healthSeverityTone(check.severity)}>
                    {healthSeverityLabel(check.severity)}
                  </Badge>
                }
              />
            ))
          )}
          <div className="px-4 py-3 text-xs text-[var(--muted-strong)] sm:px-5">
            <details>
              <summary className="cursor-pointer select-none font-medium text-[var(--ink)]">
                查看全部 {report.summary.total} 项检查
              </summary>
              <ul className="mt-2 grid gap-1.5">
                {report.checks.map((check) => (
                  <li key={check.id} className="flex min-w-0 flex-wrap items-center gap-2">
                    <Badge tone={healthSeverityTone(check.severity)}>
                      {healthSeverityLabel(check.severity)}
                    </Badge>
                    <span className="font-medium text-[var(--ink)]">{check.title}</span>
                    <span className="min-w-0 text-[var(--muted)]">{check.detail}</span>
                  </li>
                ))}
              </ul>
            </details>
          </div>
        </>
      ) : null}
    </EntityList>
  );
}
