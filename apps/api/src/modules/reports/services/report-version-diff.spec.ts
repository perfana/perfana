import { diffConfigurations } from './report-version-diff';

const header = { type: 'header', title: 'Intro', config: {} };
const slo = { type: 'slo', title: 'SLOs', config: { threshold: 2 } };
const apdex = { type: 'apdex', title: 'Apdex', config: { t: 500 } };

describe('diffConfigurations', () => {
  it('reports nothing for identical configurations', () => {
    const diff = diffConfigurations({ sections: [header, slo] }, { sections: [header, slo] });
    expect(diff).toEqual({ language: null, styling: [], sections: [], unchanged: 2 });
  });

  it('reports a changed config value by its dotted path', () => {
    const diff = diffConfigurations(
      { sections: [slo] },
      { sections: [{ ...slo, config: { threshold: 3 } }] },
    );
    expect(diff.sections).toEqual([
      {
        change: 'changed',
        type: 'slo',
        title: 'SLOs',
        fields: [{ path: 'config.threshold', from: 2, to: 3 }],
      },
    ]);
    expect(diff.unchanged).toBe(0);
  });

  it('reports an added and a removed section without marking the others changed', () => {
    const diff = diffConfigurations(
      { sections: [header, slo] },
      { sections: [header, apdex] },
    );
    expect(diff.sections).toEqual([
      { change: 'added', type: 'apdex', title: 'Apdex', fields: [] },
      { change: 'removed', type: 'slo', title: 'SLOs', fields: [] },
    ]);
    expect(diff.unchanged).toBe(1);
  });

  it('matches sections by type and title, so an insertion in the middle is one addition', () => {
    const diff = diffConfigurations(
      { sections: [header, slo] },
      { sections: [header, apdex, slo] },
    );
    expect(diff.sections).toEqual([{ change: 'added', type: 'apdex', title: 'Apdex', fields: [] }]);
    expect(diff.unchanged).toBe(2);
  });

  it('keeps repeated type and title pairs apart by occurrence', () => {
    const first = { type: 'slo', title: 'SLOs', config: { threshold: 1 } };
    const second = { type: 'slo', title: 'SLOs', config: { threshold: 9 } };
    const diff = diffConfigurations(
      { sections: [first, second] },
      { sections: [first, { ...second, config: { threshold: 10 } }] },
    );
    expect(diff.sections).toEqual([
      {
        change: 'changed',
        type: 'slo',
        title: 'SLOs',
        fields: [{ path: 'config.threshold', from: 9, to: 10 }],
      },
    ]);
  });

  it('reports a language change and a styling change', () => {
    const diff = diffConfigurations(
      { sections: [], language: 'en', styling: { primaryColor: '#000' } },
      { sections: [], language: 'nl', styling: { primaryColor: '#fff' } },
    );
    expect(diff.language).toEqual({ from: 'en', to: 'nl' });
    expect(diff.styling).toEqual([{ path: 'primaryColor', from: '#000', to: '#fff' }]);
  });

  it('treats a missing language as null, so null and absent are not a change', () => {
    const diff = diffConfigurations({ sections: [], language: null }, { sections: [] });
    expect(diff.language).toBeNull();
  });

  it('reports an array element that changed, and an array that gained an element', () => {
    const diff = diffConfigurations(
      { sections: [{ type: 'trends', config: { series: ['a'] } }] },
      { sections: [{ type: 'trends', config: { series: ['a', 'b'] } }] },
    );
    expect(diff.sections[0].fields).toEqual([
      { path: 'config.series[1]', from: null, to: 'b' },
    ]);
  });
});
