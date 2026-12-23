import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import AdaptSettingsSection from '../AdaptSettingsSection';
import { authenticatedFetch } from '@/lib/api';

jest.mock('@/lib/api', () => ({ authenticatedFetch: jest.fn() }));

const fetchMock = authenticatedFetch as jest.Mock;
const renderWith = (settings: object) => {
  fetchMock.mockReset().mockResolvedValue({ ok: true, json: async () => settings });
  render(<AdaptSettingsSection systemId="sut-1" selectedEnvironment="acc" selectedWorkload="load" />);
};
const failSwitch = () => screen.findByLabelText('Fail the test run on a regression');

it('is on by default and saves that a regression must not fail the run', async () => {
  renderWith({ adaptMode: 'DEFAULT' });
  const toggle = await failSwitch();
  expect(toggle).toBeChecked();

  fireEvent.click(toggle);
  fireEvent.click(screen.getByRole('button', { name: /save/i }));

  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  const [path, init] = fetchMock.mock.calls[1];
  expect(path).toBe('/test-runs/workload-adapt-settings');
  expect(JSON.parse(init.body)).toMatchObject({ adaptMode: 'DEFAULT', failTestRun: false });
});

it('shows the stored setting', async () => {
  renderWith({ adaptMode: 'DEFAULT', failTestRun: false });
  expect(await failSwitch()).not.toBeChecked();
});

it('is off and disabled in Baseline mode, which never fails a run', async () => {
  renderWith({ adaptMode: 'BASELINE', failTestRun: true });
  const toggle = await failSwitch();
  expect(toggle).not.toBeChecked();
  expect(toggle).toBeDisabled();
});

it('shows an error and refuses to save when the settings of the next workload do not load', async () => {
  fetchMock.mockReset().mockResolvedValueOnce({ ok: true, json: async () => ({ adaptMode: 'DEFAULT', failTestRun: false }) });
  const { rerender } = render(<AdaptSettingsSection systemId="sut-1" selectedEnvironment="acc" selectedWorkload="load" />);
  await failSwitch();

  fetchMock.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
  rerender(<AdaptSettingsSection systemId="sut-1" selectedEnvironment="acc" selectedWorkload="stress" />);

  expect(await screen.findByText('Failed to load anomaly detection settings')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /save/i })).toBeDisabled();
});
