import { AgentTelemetryService, agentTracingConfig, conversationId } from './agent-telemetry';

describe('agentTracingConfig', () => {
  it('is off, without content, when nothing is set', () => {
    expect(agentTracingConfig({})).toEqual({ enabled: false, recordContent: false });
  });

  it('does not turn on because the host has OTLP variables for other software', () => {
    expect(agentTracingConfig({ OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector:4318' }).enabled).toBe(false);
  });

  it('records content only when asked for separately', () => {
    expect(agentTracingConfig({ AGENT_TRACING_ENABLED: 'true' })).toEqual({ enabled: true, recordContent: false });
    expect(agentTracingConfig({ AGENT_TRACING_ENABLED: 'true', AGENT_TRACING_RECORD_CONTENT: 'TRUE' }).recordContent).toBe(true);
  });
});

describe('conversationId', () => {
  it('is the id of the first message, so the turns of one conversation group together', () => {
    expect(conversationId([{ id: 'm1' }, { id: 'm2' }])).toBe('m1');
  });

  it('is undefined for input that carries no usable id', () => {
    for (const messages of [[], [null], ['x'], [{ id: 7 }], [{ id: '' }], [{ id: 'x'.repeat(201) }]]) {
      expect(conversationId(messages)).toBeUndefined();
    }
  });
});

describe('AgentTelemetryService', () => {
  it('disables telemetry for the call when tracing is off', async () => {
    const before = process.env.AGENT_TRACING_ENABLED;
    delete process.env.AGENT_TRACING_ENABLED;
    try {
      const service = new AgentTelemetryService();
      await expect(service.forChat({ messages: [] })).resolves.toEqual({ isEnabled: false });
      await expect(service.onModuleDestroy()).resolves.toBeUndefined();
    } finally {
      if (before !== undefined) process.env.AGENT_TRACING_ENABLED = before;
    }
  });
});
