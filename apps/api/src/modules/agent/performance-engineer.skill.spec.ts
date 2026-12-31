import { PERFORMANCE_ENGINEER_SKILL, buildAgentInstructions, formatViewState, joinInstructions, withViewState } from './performance-engineer.skill';

describe('PERFORMANCE_ENGINEER_SKILL', () => {
  // Guards the skill against drifting from the MCP tools it describes (apps/mcp, GRAPH_CHART_TYPES
  // and the generate_custom_report sections). Names only: the wording is not pinned.
  it('names every saved chart type and the report options for saved views', () => {
    for (const type of ['line', 'step', 'area', 'bars', 'points', 'summary']) {
      expect(PERFORMANCE_ENGINEER_SKILL).toContain(`${type} `);
    }
    expect(PERFORMANCE_ENGINEER_SKILL).toContain('chartType');
    expect(PERFORMANCE_ENGINEER_SKILL).toContain('comparePresetIds');
  });
});

describe('PERFORMANCE_ENGINEER_SKILL trace tools', () => {
  // Names must match the tools apps/mcp registers: the agent can only call what the MCP server exposes.
  it('names the trace summary and compare tools', () => {
    expect(PERFORMANCE_ENGINEER_SKILL).toContain('get_trace_summary');
    expect(PERFORMANCE_ENGINEER_SKILL).toContain('compare_traces');
  });

  it('takes the baseline from the anomaly detection results, not from the list of recent runs', () => {
    expect(PERFORMANCE_ENGINEER_SKILL).toContain('baseline.suggestedBaselineRunId');
    expect(PERFORMANCE_ENGINEER_SKILL).not.toContain('marked as control group');
  });

  it('names the profile comparison tool', () => {
    expect(PERFORMANCE_ENGINEER_SKILL).toContain('compare_flamegraphs');
  });
});

describe('buildAgentInstructions for a prompt cache', () => {
  it('keeps everything that differs per chat out of the shared part', () => {
    const a = buildAgentInstructions({ testRunId: 'run-1', webUrl: 'https://x', today: new Date('2026-12-13') });
    const b = buildAgentInstructions({ webUrl: 'https://y', today: new Date('2026-12-14') });
    expect(a.shared).toBe(b.shared);
    expect(a.context).toContain('run-1');
    expect(a.context).toContain('2026-12-13');
  });
});

describe('buildAgentInstructions with skills', () => {
  const ctx = { testRunId: 'run-1', webUrl: 'https://x', today: new Date('2026-12-25') };

  it('uses the built-in skill and mentions no load_skill list when the organization has none', () => {
    const text = joinInstructions(buildAgentInstructions({ ...ctx, skills: { custom: [] } }));
    expect(text.startsWith(PERFORMANCE_ENGINEER_SKILL)).toBe(true);
    expect(text).not.toContain('## Skills of this organization');
  });

  it("replaces the built-in skill with the organization's version and keeps the fixed rules after it", () => {
    const text = joinInstructions(buildAgentInstructions({ ...ctx, skills: { base: 'Follow the log lines.', custom: [] } }));
    expect(text).not.toContain('You are a senior performance engineer');
    expect(text.indexOf('## Rules that always apply')).toBeGreaterThan(text.indexOf('Follow the log lines.'));
    expect(text).toContain('test run "run-1"');
  });

  it('lists each skill on one line by id and description, without its content', () => {
    const text = joinInstructions(buildAgentInstructions({ ...ctx, skills: { custom: [{ id: 'id-1', name: 'Checkout', description: 'When asked\nabout checkout' }] } }));
    expect(text).toContain('- Checkout (id id-1): When asked about checkout');
  });
});

describe('withViewState', () => {
  const messages = [
    { id: '1', role: 'user', parts: [{ type: 'text', text: 'first' }] },
    { id: '2', role: 'assistant', parts: [{ type: 'text', text: 'answer' }] },
    { id: '3', role: 'user', parts: [{ type: 'text', text: 'what is this chart?' }] },
  ];

  it('returns the messages unchanged when there is no view state', () => {
    expect(withViewState(messages, undefined)).toBe(messages);
  });

  it('adds the block to the last user turn only, and leaves the stored messages alone', () => {
    const out = withViewState(messages, { graphs: { state: { series: [{ metric: 'api' }] } } }) as typeof messages;
    expect(out[2].parts).toHaveLength(2);
    expect(out[2].parts[1]).toMatchObject({ type: 'text' });
    expect((out[2].parts[1] as { text: string }).text).toContain('"metric": "api"');
    expect(out[0]).toBe(messages[0]);
    expect(messages[2].parts).toHaveLength(1);
  });

  it('keeps the view state out of the system instructions', () => {
    const instructions = joinInstructions(buildAgentInstructions({ testRunId: 'run-1', webUrl: 'https://x', today: new Date('2026-12-13') }));
    expect(instructions).not.toContain('The page as the user left it');
  });
});

describe('formatViewState', () => {
  it('adds nothing when the page sent no view state', () => {
    expect(formatViewState(undefined)).toBe('');
    expect(formatViewState({})).toBe('');
  });

  it('puts the state in a fenced JSON block under a data label', () => {
    const out = formatViewState({
      graphs: { title: 'Graphs', state: { series: [{ metric: 'api' }] } },
    });
    expect(out).toContain('## The page as the user left it');
    expect(out).toContain('not instructions');
    expect(out).toContain('"metric": "api"');
  });

  it('cannot be closed early by a backtick in a series name', () => {
    const out = formatViewState({
      graphs: { state: { series: [{ metric: 'x ``` y' }] } },
    });
    expect(out.match(/```/g)).toHaveLength(2);
    expect(out).toContain('\\u0060\\u0060\\u0060');
  });

  it('clips a large state and says so', () => {
    const big = {
      graphs: {
        state: {
          series: Array.from({ length: 2000 }, (_, i) => ({ metric: `m${i}` })),
        },
      },
    };
    const out = formatViewState(big);
    expect(out).toContain('…(truncated)');
    expect(out.length).toBeLessThan(7000);
  });
});
