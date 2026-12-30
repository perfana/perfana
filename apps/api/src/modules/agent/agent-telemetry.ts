import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import type { streamText } from 'ai';
import type { TracerProvider } from '@opentelemetry/sdk-trace';

/**
 * Optional OpenTelemetry tracing of Ask Perfana: one trace per answer, with a span per model call
 * (its token counts, cached ones included) and per tool call. Off unless AGENT_TRACING_ENABLED=true.
 *
 * Where the spans go is the exporter's own configuration, the standard OTEL_EXPORTER_OTLP_*
 * variables, so any OTLP/HTTP backend works. The separate switch is on purpose: a host that already
 * sets those variables for other software must not start sending chats somewhere.
 *
 * Nothing is registered globally. The provider is private to this service and reaches the AI SDK
 * per call, so no other code in the API is traced by turning this on.
 */

type Telemetry = NonNullable<Parameters<typeof streamText>[0]['telemetry']>;

const AGENT_FUNCTION_ID = 'ask-perfana';

const isTrue = (v: string | undefined): boolean => v?.trim().toLowerCase() === 'true';

export interface AgentTracingConfig {
  enabled: boolean;
  /** Prompts, answers, tool arguments and tool results: test data, so only on request. */
  recordContent: boolean;
}

export function agentTracingConfig(env: NodeJS.ProcessEnv = process.env): AgentTracingConfig {
  return { enabled: isTrue(env.AGENT_TRACING_ENABLED), recordContent: isTrue(env.AGENT_TRACING_RECORD_CONTENT) };
}

/**
 * Groups the turns of one conversation. The client's chat id is per test run and survives "New
 * conversation", so it would merge every chat about a run; the first message's id does not.
 */
export function conversationId(messages: unknown[]): string | undefined {
  const id = (messages[0] as { id?: unknown } | null | undefined)?.id;
  return typeof id === 'string' && id.length > 0 && id.length <= 200 ? id : undefined;
}

@Injectable()
export class AgentTelemetryService implements OnModuleDestroy {
  private readonly logger = new Logger(AgentTelemetryService.name);
  private provider?: Promise<TracerProvider>;

  /** The `telemetry` option of streamText for one answer. */
  async forChat(chat: { messages: unknown[]; testRunId?: string; organizationId?: string | null }): Promise<Telemetry> {
    const { enabled, recordContent } = agentTracingConfig();
    if (!enabled) return { isEnabled: false };
    try {
      this.provider ??= this.createProvider(recordContent);
      const [{ OpenTelemetry }, provider] = await Promise.all([import('@ai-sdk/otel'), this.provider]);
      // On every span, not only the root: Langfuse filters and groups on span attributes.
      const attributes = {
        'gen_ai.conversation.id': conversationId(chat.messages),
        'perfana.test_run_id': chat.testRunId,
        'perfana.organization_id': chat.organizationId ?? undefined,
      };
      return {
        functionId: AGENT_FUNCTION_ID,
        recordInputs: recordContent,
        recordOutputs: recordContent,
        integrations: [
          new OpenTelemetry({ tracer: provider.getTracer(AGENT_FUNCTION_ID), agentSpanName: 'functionId', enrichSpan: () => attributes }),
        ],
      };
    } catch (err) {
      // Tracing must never cost a user their answer.
      this.logger.warn(`Agent tracing is off for this chat: ${err instanceof Error ? err.message : String(err)}`);
      return { isEnabled: false };
    }
  }

  /** Sends what the batch still holds. */
  async onModuleDestroy(): Promise<void> {
    await this.provider?.then((p) => p.shutdown()).catch((err: unknown) => {
      this.logger.warn(`Flushing agent traces failed: ${err instanceof Error ? err.message : String(err)}`);
    });
  }

  private async createProvider(recordContent: boolean): Promise<TracerProvider> {
    const [api, sdk, { OTLPTraceExporter }, res] = await Promise.all([
      import('@opentelemetry/api'),
      import('@opentelemetry/sdk-trace'),
      import('@opentelemetry/exporter-trace-otlp-proto'),
      import('@opentelemetry/resources'),
    ]);
    // Without a diag logger a refused or unreachable endpoint fails in silence. The component's name
    // comes first and the reason after it, so every argument is needed. Errors only: Langfuse answers
    // a successful export with JSON instead of protobuf, which the exporter warns about on every batch.
    const error = (...parts: unknown[]): void => this.logger.warn(`Agent tracing: ${parts.map((p) => (p instanceof Error ? p.message : String(p))).join(' ')}`);
    const ignore = (): void => undefined;
    api.diag.setLogger({ error, warn: ignore, info: ignore, debug: ignore, verbose: ignore }, api.DiagLogLevel.ERROR);
    this.logger.log(`Agent tracing is on; prompts, answers and tool data are ${recordContent ? 'recorded' : 'not recorded'}`);
    return new sdk.TracerProvider({
      // OTEL_SERVICE_NAME and OTEL_RESOURCE_ATTRIBUTES win over the default name.
      resource: res.resourceFromAttributes({ 'service.name': AGENT_FUNCTION_ID }).merge(res.detectResources({ detectors: [res.envDetector] })),
      // The exporter reads OTEL_EXPORTER_OTLP_(TRACES_)ENDPOINT, _HEADERS and the rest itself.
      spanProcessors: [new sdk.BatchSpanProcessor({ exporter: new OTLPTraceExporter() })],
    });
  }
}
