import React from 'react';
import { render, screen } from '@testing-library/react';
import { ConfigDiffTable } from '../components/ConfigDiffTable';
import type { ConfigComparison } from '../types';

const REPO = 'https://bitbucket.example.com/projects/PROJ/repos/repo';

const comparison = (overrides: Partial<ConfigComparison> = {}): ConfigComparison => ({
  key: REPO,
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

const linkFor = (text: string) => screen.getByText(text).closest('a');

describe('ConfigDiffTable diff links', () => {
  it('links a github-tagged change to GitHub compare with previous...current', () => {
    renderRow(['github']);
    expect(linkFor('View diff on GitHub')).toHaveAttribute('href', `${REPO}/compare/bbb222...aaa111`);
  });

  it('links a bitbucket-tagged change to the Data Center compare diff, current as source and previous as target', () => {
    renderRow(['bitbucket']);
    expect(linkFor('View diff on Bitbucket')).toHaveAttribute(
      'href',
      `${REPO}/compare/diff?sourceBranch=aaa111&targetBranch=bbb222`,
    );
  });

  it('matches the provider tag case-insensitively', () => {
    renderRow(['Bitbucket']);
    expect(linkFor('View diff on Bitbucket')).toBeInTheDocument();
  });

  it('does not double the slash when the key ends with one', () => {
    renderRow(['bitbucket'], { key: `${REPO}/` });
    expect(linkFor('View diff on Bitbucket')).toHaveAttribute(
      'href',
      `${REPO}/compare/diff?sourceBranch=aaa111&targetBranch=bbb222`,
    );
  });

  it('shows no link for an untagged key', () => {
    renderRow(['version']);
    expect(screen.queryByText(/View diff on/)).not.toBeInTheDocument();
  });

  it('shows no link when the value is unchanged', () => {
    renderRow(['bitbucket'], { currentValue: 'bbb222' });
    expect(screen.queryByText(/View diff on/)).not.toBeInTheDocument();
  });

  it('shows no link for a key that is not http or https', () => {
    renderRow(['github'], { key: 'javascript:alert(1)//' });
    expect(screen.queryByText(/View diff on/)).not.toBeInTheDocument();
  });
});
