import { Module, OnModuleInit } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GeneratedReport, ReportTemplate, TestRun, SystemUnderTest, TestRunConfiguration, TracingService } from '@perfana/shared';
import { ReportGenerationController } from './controllers/report-generation.controller';
import { ReportTemplateController } from './controllers/report-template.controller';
import { ReportShareController } from './controllers/report-share.controller';
import { ReportGenerationService } from './services/report-generation.service';
import { ReportTemplateService } from './services/report-template.service';
import { ReportShareService } from './services/report-share.service';
import { HtmlGenerationProcessor } from './processors/html-generation.processor';
import { PdfGenerationProcessor } from './processors/pdf-generation.processor';
import { CommonModule } from '../../common/common.module';
import { AuditModule } from '../audit/audit.module';
import { AuditResourceRegistry } from '../audit/audit-resource-registry';

// Report Generation Services (Orchestrator Pattern)
import { ReportGenerationValidatorService } from './services/report-generation-validator.service';
import { ReportDataFetcherService } from './services/report-data-fetcher.service';
import { ReportUtilsService } from './services/report-utils.service';
import { ReportHtmlCompilerService } from './services/report-html-compiler.service';

// Section Renderers
import { HeaderRenderer } from './renderers/header-renderer';
import { TextBlockRenderer } from './renderers/text-block-renderer';
import { SloRenderer } from './renderers/slo-renderer';
import { ApdexRenderer } from './renderers/apdex-renderer';
import { TransactionResponseTimesRenderer } from './renderers/transaction-response-times-renderer';
import { RegressionsRenderer } from './renderers/regressions-renderer';
import { AwrRenderer } from './renderers/awr-renderer';
import { TrendsRenderer } from './renderers/trends-renderer';
import { ComparisonsRenderer } from './renderers/comparisons-renderer';
import { ChartSvgService } from './renderers/chart-svg.service';
import { GraphsRenderer } from './renderers/graphs-renderer';
import { Top10ListsRenderer } from './renderers/top-10-lists-renderer';
import { ErrorAnalysisRenderer } from './renderers/error-analysis-renderer';
import { DynatraceHostsRenderer } from './renderers/dynatrace-hosts-renderer';
import { CommentsRenderer } from './renderers/comments-renderer';
import { LokiLogsRenderer } from './renderers/loki-logs-renderer';
import { LokiModule } from '../loki/loki.module';
import { ElasticsearchLogsRenderer } from './renderers/elasticsearch-logs-renderer';
import { ElasticsearchModule } from '../elasticsearch/elasticsearch.module';
import { DistributedTracingRenderer } from './renderers/distributed-tracing-renderer';
import { TempoModule } from '../tempo/tempo.module';
import { TraceAnalysisModule } from '../trace-analysis/trace-analysis.module';
import { DynatraceModule } from '../dynatrace/dynatrace.module';
import { PlaceholderRenderer } from './renderers/placeholder-renderer';
import { IndexRenderer } from './renderers/index-renderer';
import { SeriesGroupResolver } from '../metrics/series-group-resolver';

@Module({
  imports: [
    TypeOrmModule.forFeature([GeneratedReport, ReportTemplate, TestRun, SystemUnderTest, TestRunConfiguration, TracingService]),
    CommonModule, // Provides AuthorizationService
    AuditModule, // Phase 5a — provides AuditService + AuditResourceRegistry
    DynatraceModule, // DynatraceService for the Dynatrace Hosts section
    LokiModule, // LokiService for the Loki Logs section
    ElasticsearchModule, // ElasticsearchService for the Elasticsearch Logs section
    TempoModule, // TempoService: the tracing instance access check for the Distributed Tracing section
    TraceAnalysisModule, // TraceAnalysisService: the summary and comparison the section renders
  ],
  controllers: [ReportGenerationController, ReportTemplateController, ReportShareController],
  providers: [
    // Core Services
    ReportGenerationService,
    ReportTemplateService,
    ReportShareService,

    // Processors
    HtmlGenerationProcessor,
    PdfGenerationProcessor,

    // Report Generation Services (Orchestrator Pattern)
    ReportGenerationValidatorService,
    ReportDataFetcherService,
    // A stateless class with no dependencies: provided here rather than importing MetricsModule,
    // which would pull its repositories into the reports module for one lookup helper.
    SeriesGroupResolver,
    ReportUtilsService,
    ReportHtmlCompilerService,

    // Section Renderers
    HeaderRenderer,
    TextBlockRenderer,
    SloRenderer,
    ApdexRenderer,
    TransactionResponseTimesRenderer,
    RegressionsRenderer,
    AwrRenderer,
    TrendsRenderer,
    ComparisonsRenderer,
    ChartSvgService,
    GraphsRenderer,
    Top10ListsRenderer,
    ErrorAnalysisRenderer,
    DynatraceHostsRenderer,
    CommentsRenderer,
    LokiLogsRenderer,
    ElasticsearchLogsRenderer,
    DistributedTracingRenderer,
    PlaceholderRenderer,
    IndexRenderer,
  ],
  exports: [
    ReportGenerationService,
    ReportTemplateService,
    ReportShareService,
    HtmlGenerationProcessor,
    PdfGenerationProcessor,
    // The Jira integration builds an issue from the same queries and wording as a report.
    ReportDataFetcherService,
    SloRenderer,
    RegressionsRenderer,
    ErrorAnalysisRenderer,
  ],
})
export class ReportsModule implements OnModuleInit {
  constructor(private readonly auditRegistry: AuditResourceRegistry) {}

  onModuleInit(): void {
    // Phase 5a — both entities are registered so the per-resource audit
    // history endpoint can resolve their types. ReportTemplate gets full CRUD
    // rows; GeneratedReport gets DELETE-only rows (per the brainstorm).
    this.auditRegistry.register('report-templates', ReportTemplate);
    this.auditRegistry.register('generated-reports', GeneratedReport);
  }
}