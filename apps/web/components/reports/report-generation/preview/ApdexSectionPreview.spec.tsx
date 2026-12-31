import { render, waitFor } from '@testing-library/react';
import { previewSection } from '@/lib/api/reports';
import ApdexSectionPreview from './ApdexSectionPreview';

jest.mock('@/lib/api/reports', () => ({ previewSection: jest.fn().mockResolvedValue('<p>ok</p>') }));

it('previews the config as the report will read it, the comments switch included', async () => {
  const config = { excludeRampUp: true, includeComments: false };
  render(<ApdexSectionPreview testRunId="run-1" config={config} />);
  await waitFor(() => expect(previewSection).toHaveBeenCalled());
  expect((previewSection as jest.Mock).mock.calls[0][0].config).toEqual(config);
});
