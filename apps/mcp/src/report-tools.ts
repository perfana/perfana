import type { PerfanaClient } from './perfana-client.js';

/**
 * The report tools: list a run's templates and generate a report from one. Handlers are plain
 * functions over a client so they can be tested without the stdio server.
 */

/** Statuses after which the HTML exists or never will; a copy of the API's REPORT_STATUS_VALUES split. */
const DONE = new Set(['html_complete', 'pdf_processing', 'pdf_complete', 'failed']);

const json = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }] });

/** The run page; generated reports are listed on its Reports card. */
export function reportLink(webBase: string, testRunId: string): string {
  return `${webBase}/test-runs/${encodeURIComponent(testRunId)}`;
}

export async function listReportTemplates(client: PerfanaClient, args: { testRunId: string }) {
  const run = await client.getTestRun(args.testRunId);
  const templates = await client.getReportTemplates(run.system_under_test_id, run.test_environment, run.workload);
  return json({
    scope: { testEnvironment: run.test_environment, workload: run.workload },
    templates: templates.map((t) => ({ id: t.id, name: t.name, sections: t.section_count, isDefault: t.is_default })),
    ...(templates.some((t) => t.is_default) ? {} : { note: 'No default template: pass templateId or templateName to generate_report.' }),
  });
}

export async function generateReport(
  client: PerfanaClient,
  webBase: string,
  args: { testRunId: string; templateId?: string; templateName?: string; name?: string; language?: 'en' | 'nl'; waitSeconds?: number },
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
) {
  const started = await client.generateReport({
    test_run_id: args.testRunId,
    ...(args.templateId ? { template_id: args.templateId } : {}),
    ...(args.templateName ? { template_name: args.templateName } : {}),
    ...(args.name ? { name: args.name } : {}),
    ...(args.language ? { language: args.language } : {}),
  });

  return awaitReport(client, webBase, args.testRunId, started.report_id, args.waitSeconds, sleep, 'generate_report');
}

/** Wait for a started report to render, then answer with its status and link. */
export async function awaitReport(
  client: PerfanaClient,
  webBase: string,
  testRunId: string,
  reportId: string,
  waitSeconds: number | undefined,
  sleep: (ms: number) => Promise<void>,
  toolName: string,
) {
  // ponytail: poll every 3 s; the API has no completion push for a key, and a report renders in ~30 s.
  const deadline = Date.now() + (waitSeconds ?? 90) * 1000;
  let report = await client.getReport(reportId);
  while (!DONE.has(report.status) && Date.now() < deadline) {
    await sleep(3000);
    report = await client.getReport(reportId);
  }

  const link = reportLink(webBase, testRunId);
  return json({
    reportId: report.id,
    name: report.name,
    status: report.status,
    ...(report.status === 'failed' ? { error: report.error_message ?? 'Report generation failed' } : {}),
    shared: report.share_enabled ?? false,
    link,
    next:
      report.status === 'failed'
        ? `Tell the user generation failed and why. Calling ${toolName} again creates a new report.`
        : DONE.has(report.status)
          ? 'Give the user the link; the report is on the run\'s Reports card. It is private until a person turns sharing on.'
          : `Still rendering. Tell the user it will appear on the run's Reports card shortly; do not call ${toolName} again, that creates a second report.`,
  });
}
