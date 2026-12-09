import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { ConfigDiffTable } from '../components/ConfigDiffTable';
import type { ConfigComparison } from '../types';

const GITHUB_REPO = 'https://github.example.com/acme/shop';
const BITBUCKET_REPO = 'https://bitbucket.example.com/projects/PROJ/repos/repo';

const comparison = (overrides: Partial<ConfigComparison> = {}): ConfigComparison => ({
  key: GITHUB_REPO,
  currentValue: 'aaa111',
  currentTags: null,
  previousValue: 'bbb222',
  previousTags: null,
  status: 'changed',
  isExpected: false,
  ...overrides,
});

const renderRow = (tags: string[], overrides: Partial<ConfigComparison> = {}) => {
  const item = comparison(overrides);
  render(
    <ConfigDiffTable
      comparisons={[item]}
      selectedRelatedTestRun="RUN-1"
      testRunConfigs={[{ key: item.key, tags }]}
      expectedChangesLoading={false}
      onToggleExpectedChange={jest.fn()}
    />,
  );
};

describe('ConfigDiffTable value copy buttons', () => {
  let writeText: jest.Mock;

  beforeEach(() => {
    writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  });

  it('copies the baseline and the current value from their own copy buttons', async () => {
    renderRow(['version']);
    fireEvent.click(screen.getByRole('button', { name: 'Copy baseline value' }));
    await act(async () => {});
    expect(writeText).toHaveBeenLastCalledWith('bbb222');

    fireEvent.click(screen.getByRole('button', { name: 'Copy current value' }));
    await act(async () => {});
    expect(writeText).toHaveBeenLastCalledWith('aaa111');
  });

  it('shows no copy button for a value that is not present', () => {
    renderRow(['version'], { previousValue: null, status: 'new' });
    expect(screen.queryByRole('button', { name: 'Copy baseline value' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy current value' })).toBeInTheDocument();
  });
});

describe('ConfigDiffTable commit links', () => {
  it('links a github SHA to the GitHub commit page in a new tab', () => {
    renderRow(['github']);
    const current = screen.getByRole('link', { name: 'aaa111' });
    expect(current).toHaveAttribute('href', `${GITHUB_REPO}/commit/aaa111`);
    expect(current).toHaveAttribute('target', '_blank');
    expect(current).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByRole('link', { name: 'bbb222' })).toHaveAttribute('href', `${GITHUB_REPO}/commit/bbb222`);
  });

  it('links a bitbucket SHA to the Data Center commits page', () => {
    renderRow(['bitbucket'], { key: BITBUCKET_REPO });
    expect(screen.getByRole('link', { name: 'aaa111' })).toHaveAttribute('href', `${BITBUCKET_REPO}/commits/aaa111`);
  });

  it('leaves an untagged value as plain text', () => {
    renderRow(['version'], { key: 'app.version' });
    expect(screen.queryByRole('link', { name: 'aaa111' })).not.toBeInTheDocument();
    expect(screen.getByText('aaa111')).toBeInTheDocument();
  });

  it('does not link a key that is not http or https', () => {
    renderRow(['github'], { key: 'javascript:alert(1)//' });
    expect(screen.queryByRole('link', { name: 'aaa111' })).not.toBeInTheDocument();
  });
});
