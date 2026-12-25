import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { JiraFormDialog } from './JiraIntegration';

it('asks for the token again when a cloud id moves the requests to another host', () => {
  const editing = { id: 'c1', label: 'J', deployment: 'cloud', baseUrl: 'https://a.atlassian.net', username: 'me@x', cloudId: null, apiToken: '[MASKED]', projectKey: 'PERF', issueType: 'Bug', useProxy: false };
  render(<JiraFormDialog open editing={editing as never} proxyConfigured={false} onClose={jest.fn()} onSave={jest.fn()} />);
  expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  fireEvent.change(screen.getByLabelText(/^Cloud ID/), { target: { value: 'abc' } });
  expect(screen.getByText(/needs the token entered again/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
});
