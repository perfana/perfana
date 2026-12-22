import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import AlertLabelsSection from '../AlertLabelsSection';
import { updateSystemUnderTest } from '@/lib/systems';

jest.mock('@/lib/systems', () => ({ updateSystemUnderTest: jest.fn() }));

const system = { id: 'sut-1', name: 'shop', alert_system_labels: ['job'], alert_environment_labels: null };
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

it('shows the stored labels and saves edited ones as lists', async () => {
  (updateSystemUnderTest as jest.Mock).mockResolvedValueOnce({});
  const onUpdate = jest.fn();
  render(<AlertLabelsSection systemUnderTest={system} onUpdate={onUpdate} />);
  const save = screen.getByRole('button', { name: /save/i });
  expect(screen.getByLabelText('Labels for system under test')).toHaveValue('job');
  expect(save).toBeDisabled();

  type('Labels for system under test', ' job,  app, job ');
  type('Labels for test environment', 'namespace');
  fireEvent.click(save);

  const labels = { alert_system_labels: ['job', 'app'], alert_environment_labels: ['namespace'] };
  await waitFor(() => expect(updateSystemUnderTest).toHaveBeenCalledWith('sut-1', labels));
  await waitFor(() => expect(onUpdate).toHaveBeenCalledWith({ ...system, ...labels }));
});

it('shows why a save failed', async () => {
  (updateSystemUnderTest as jest.Mock).mockRejectedValueOnce(new Error('no spaces'));
  render(<AlertLabelsSection systemUnderTest={system} onUpdate={jest.fn()} />);
  type('Labels for test environment', 'namespace');
  fireEvent.click(screen.getByRole('button', { name: /save/i }));
  expect(await screen.findByText('no spaces')).toBeInTheDocument();
});
