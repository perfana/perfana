import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import SplunkSection from '../SplunkSection';
import * as splunk from '@/lib/splunk';

jest.mock('@/lib/splunk', () => ({
  ...jest.requireActual('@/lib/splunk'),
  fetchSplunkConfigs: jest.fn(),
  fetchSplunkMappings: jest.fn(),
  fetchSplunkQueries: jest.fn(),
  discoverSplunkSources: jest.fn(async () => []),
  updateSplunkMapping: jest.fn(),
  createSplunkMapping: jest.fn(),
  fetchSplunkSystemLogFields: jest.fn(async () => ({ levelField: null, serviceField: null })),
  saveSplunkSystemLogFields: jest.fn(),
}));

const props = { systemId: 'sut-1', systemName: 'my-sut', organizationId: 'org-1', selectedEnvironment: 'prod', selectedWorkload: 'peak' };
const mapping = {
  id: 'm-1', splunkConfigId: 'cfg-1', systemUnderTestId: 'sut-1', level: 'environment', testEnvironment: 'prod', workload: null,
  indexName: 'app', sourcetype: null, hostPattern: 'be-*', eventFilter: 'objStore="a"', labels: ['backend'],
};

it('edits a source in place, opening on its stored values', async () => {
  jest.mocked(splunk.fetchSplunkConfigs).mockResolvedValue([{ id: 'cfg-1', organizationId: 'org-1', label: 'Splunk' }] as never);
  jest.mocked(splunk.fetchSplunkMappings).mockResolvedValue([mapping] as never);
  jest.mocked(splunk.fetchSplunkQueries).mockResolvedValue([]);
  jest.mocked(splunk.updateSplunkMapping).mockResolvedValue({} as never);

  render(<SplunkSection {...props} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Edit index=app host=be-* (objStore="a")' }));

  expect(await screen.findByText('Edit Splunk source')).toBeInTheDocument();
  expect(screen.getByLabelText(/Host or pattern/)).toHaveValue('be-*');
  expect(screen.getByLabelText(/Labels/)).toHaveValue('backend');
  expect(screen.getByLabelText(/Event filter/)).toHaveValue('objStore="a"');

  await userEvent.type(screen.getByLabelText(/Sourcetype/), 'log4j');
  await userEvent.clear(screen.getByLabelText(/Event filter/));
  await userEvent.type(screen.getByLabelText(/Event filter/), 'objStore IN ("a", "b")');
  await userEvent.click(screen.getByRole('radio', { name: /Workload peak only/ }));
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));

  await waitFor(() => expect(splunk.updateSplunkMapping).toHaveBeenCalledWith('m-1', {
    level: 'workload', testEnvironment: 'prod', workload: 'peak',
    indexName: 'app', sourcetype: 'log4j', hostPattern: 'be-*', eventFilter: 'objStore IN ("a", "b")', labels: ['backend'],
  }));
  expect(splunk.createSplunkMapping).not.toHaveBeenCalled();
});

it("saves the system's own log fields, showing the connection's as the default", async () => {
  jest.mocked(splunk.fetchSplunkConfigs).mockResolvedValue([{ id: 'cfg-1', organizationId: 'org-1', label: 'Splunk', levelField: 'log_level', serviceField: 'service' }] as never);
  jest.mocked(splunk.fetchSplunkMappings).mockResolvedValue([mapping] as never);
  jest.mocked(splunk.fetchSplunkQueries).mockResolvedValue([]);
  jest.mocked(splunk.saveSplunkSystemLogFields).mockResolvedValue({ levelField: 'severity', serviceField: null });

  render(<SplunkSection {...props} />);
  const level = await screen.findByLabelText('Field that holds the log level');
  expect(level).toHaveAttribute('placeholder', 'log_level');
  expect(screen.getByRole('button', { name: 'Save fields' })).toBeDisabled();

  await userEvent.type(level, 'severity');
  await userEvent.click(screen.getByRole('button', { name: 'Save fields' }));
  await waitFor(() => expect(splunk.saveSplunkSystemLogFields).toHaveBeenCalledWith('sut-1', { levelField: 'severity', serviceField: null }));
});
