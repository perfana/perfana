import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { AttentionSummary } from '@/lib/api';
import { AttentionSection } from './AttentionSection';

const mockAttention = jest.fn();
jest.mock('@/hooks/useAttention', () => ({ useAttention: () => mockAttention() }));
jest.mock('@/lib/contexts/organization-context', () => ({ useOrganizationContext: () => ({ currentOrganizationId: 'org1' }) }));

const mockMarkReviewed = jest.fn();
jest.mock('@/lib/api', () => ({ markReviewed: (...args: unknown[]) => mockMarkReviewed(...args) }));

const ref = (testRunId: string) => ({ testRunId, environment: 'acc', workload: 'load', systemName: 'Web shop', createdAt: new Date().toISOString() });

it('links a failed run to the run and a mention to its comment, and folds a long list', () => {
  const data: AttentionSummary = {
    unreviewedFailures: { count: 60, runs: Array.from({ length: 7 }, (_, i) => ({ ...ref(`run-${i}`), id: `uuid-${i}`, slo: false, anomalyDetection: null })) },
    unreadComments: { count: 1, mentions: 1, comments: [{ ...ref('run-9'), id: 'c1', card: 'graphs', body: '@Me look', authorName: 'Anna', authorKind: 'user', mentionsMe: true }] },
  };
  mockAttention.mockReturnValue({ data, isError: false });
  render(<AttentionSection />);

  const failures = within(screen.getByRole('region', { name: 'Failed test runs to review' }));
  expect(failures.getAllByRole('listitem')).toHaveLength(5);
  expect(failures.getAllByText('SLO failed')).toHaveLength(5);
  expect(failures.getByRole('link', { name: 'run-0' })).toHaveAttribute('href', '/test-runs/run-0?system=Web+shop&environment=acc&workload=load&organizationId=org1');
  fireEvent.click(failures.getByRole('button', { name: 'Show 2 more' }));
  expect(failures.getAllByRole('listitem')).toHaveLength(7);
  expect(failures.getByText('The newest 7 of 60')).toBeInTheDocument();

  const comments = within(screen.getByRole('region', { name: 'Unread comments' }));
  expect(comments.getByText('Mentions you')).toBeInTheDocument();
  expect(comments.getByRole('link', { name: 'Anna on Graphs' }).getAttribute('href')).toMatch(/^\/test-runs\/run-9\?.*card=graphs&comment=c1$/);
});

it('marks one item or the whole list as reviewed, then reloads, and says so when that fails', async () => {
  const refetch = jest.fn().mockResolvedValue(undefined);
  const data: AttentionSummary = {
    unreviewedFailures: { count: 60, runs: [0, 1].map((i) => ({ ...ref(`run-${i}`), id: `uuid-${i}`, slo: false, anomalyDetection: null })) },
    unreadComments: { count: 1, mentions: 0, comments: [{ ...ref('run-9'), id: 'c1', card: 'graphs', body: 'look', authorName: 'Anna', authorKind: 'user', mentionsMe: false }] },
  };
  mockAttention.mockReturnValue({ data, isError: false, refetch });
  mockMarkReviewed.mockResolvedValue(undefined);
  render(<AttentionSection />);

  fireEvent.click(screen.getByRole('button', { name: 'Mark as reviewed: run-1' }));
  await waitFor(() => expect(refetch).toHaveBeenCalledTimes(1));
  expect(mockMarkReviewed).toHaveBeenLastCalledWith({ testRunIds: ['uuid-1'] }, 'org1');

  const all = screen.getByRole('button', { name: 'Mark newest 2 as reviewed' });
  await waitFor(() => expect(all).toBeEnabled());
  fireEvent.click(all);
  await waitFor(() => expect(refetch).toHaveBeenCalledTimes(2));
  expect(mockMarkReviewed).toHaveBeenLastCalledWith({ testRunIds: ['uuid-0', 'uuid-1'] }, 'org1');

  mockMarkReviewed.mockRejectedValue(new Error('no'));
  const comments = screen.getByRole('button', { name: 'Mark all as reviewed' });
  await waitFor(() => expect(comments).toBeEnabled());
  fireEvent.click(comments);
  expect(await screen.findByText(/Could not mark as reviewed/)).toBeInTheDocument();
  expect(mockMarkReviewed).toHaveBeenLastCalledWith({ commentIds: ['c1'] }, 'org1');
  expect(refetch).toHaveBeenCalledTimes(2);
});

it('says so when there is nothing, and offers a retry when loading failed', () => {
  mockAttention.mockReturnValue({ data: { unreviewedFailures: { count: 0, runs: [] }, unreadComments: { count: 0, mentions: 0, comments: [] } }, isError: false });
  const { rerender } = render(<AttentionSection />);
  expect(screen.getByText(/You have reviewed every failed test run/)).toBeInTheDocument();
  const refetch = jest.fn();
  mockAttention.mockReturnValue({ data: undefined, isError: true, refetch });
  rerender(<AttentionSection />);
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(refetch).toHaveBeenCalled();
});
