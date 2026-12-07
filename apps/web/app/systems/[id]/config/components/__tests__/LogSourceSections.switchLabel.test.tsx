import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import LokiSection from '../LokiSection';
import ElasticsearchSection from '../ElasticsearchSection';
import SplunkSection from '../SplunkSection';
import * as loki from '@/lib/loki';
import * as es from '@/lib/elasticsearch';
import * as splunk from '@/lib/splunk';

// MUI 7 ignores `inputProps` on <Switch>, so a label passed that way never reaches the input and
// the "Collect" switch is announced with no name. These cases find it by its label.

jest.mock('@/lib/loki', () => ({
  ...jest.requireActual('@/lib/loki'),
  fetchLokiConfigs: jest.fn(),
  fetchLokiMappings: jest.fn(),
  fetchLokiQueries: jest.fn(),
  updateLokiQuery: jest.fn(),
}));
jest.mock('@/lib/elasticsearch', () => ({
  ...jest.requireActual('@/lib/elasticsearch'),
  fetchEsConfigs: jest.fn(),
  fetchEsMappings: jest.fn(),
  fetchEsQueries: jest.fn(),
  updateEsQuery: jest.fn(),
}));
jest.mock('@/lib/splunk', () => ({
  ...jest.requireActual('@/lib/splunk'),
  fetchSplunkConfigs: jest.fn(),
  fetchSplunkMappings: jest.fn(),
  fetchSplunkQueries: jest.fn(),
  updateSplunkQuery: jest.fn(),
}));

const scope = { systemUnderTestId: 'sut-1', testEnvironment: 'prod', workload: 'peak' };
const props = { systemId: 'sut-1', systemName: 'my-sut', organizationId: 'org-1', selectedEnvironment: 'prod', selectedWorkload: 'peak' };

describe('log-source sections: the Collect switch carries its accessible name', () => {
  beforeEach(() => jest.clearAllMocks());

  it('Loki', async () => {
    jest.mocked(loki.fetchLokiConfigs).mockResolvedValue([{ id: 'cfg-1', organizationId: 'org-1', name: 'Loki', levelLabel: 'level' }] as never);
    jest.mocked(loki.fetchLokiMappings).mockResolvedValue([]);
    jest.mocked(loki.fetchLokiQueries).mockResolvedValue([
      { id: 'q-1', lokiConfigId: 'cfg-1', ...scope, panelTitle: 'Errors by service', logql: '{app="x"}', aggregation: 'count', splitBy: null, enabled: true },
    ] as never);
    jest.mocked(loki.updateLokiQuery).mockResolvedValue({} as never);

    render(<LokiSection {...props} />);
    const sw = await screen.findByRole('switch', { name: 'Collect Errors by service' });
    await userEvent.click(sw);
    await waitFor(() => expect(loki.updateLokiQuery).toHaveBeenCalledWith('q-1', { enabled: false }));
  });

  it('Elasticsearch', async () => {
    jest.mocked(es.fetchEsConfigs).mockResolvedValue([{ id: 'cfg-1', organizationId: 'org-1', label: 'ES', levelField: 'level' }] as never);
    jest.mocked(es.fetchEsMappings).mockResolvedValue([]);
    jest.mocked(es.fetchEsQueries).mockResolvedValue([
      { id: 'q-1', elasticsearchConfigId: 'cfg-1', ...scope, panelTitle: 'Errors by service', query: '$entities', aggregation: 'count', splitBy: null, enabled: true },
    ] as never);
    jest.mocked(es.updateEsQuery).mockResolvedValue({} as never);

    render(<ElasticsearchSection {...props} />);
    const sw = await screen.findByRole('switch', { name: 'Collect Errors by service' });
    await userEvent.click(sw);
    await waitFor(() => expect(es.updateEsQuery).toHaveBeenCalledWith('q-1', { enabled: false }));
  });

  it('Splunk', async () => {
    jest.mocked(splunk.fetchSplunkConfigs).mockResolvedValue([{ id: 'cfg-1', organizationId: 'org-1', name: 'Splunk' }] as never);
    jest.mocked(splunk.fetchSplunkMappings).mockResolvedValue([]);
    jest.mocked(splunk.fetchSplunkQueries).mockResolvedValue([
      { id: 'q-1', splunkConfigId: 'cfg-1', ...scope, panelTitle: 'Errors by host', spl: 'search error', aggregation: 'count', splitBy: null, enabled: true },
    ] as never);
    jest.mocked(splunk.updateSplunkQuery).mockResolvedValue({} as never);

    render(<SplunkSection {...props} />);
    const sw = await screen.findByRole('switch', { name: 'Collect Errors by host' });
    await userEvent.click(sw);
    await waitFor(() => expect(splunk.updateSplunkQuery).toHaveBeenCalledWith('q-1', { enabled: false }));
  });
});
