// Value: protects=the Trends presets table offers delete only where the API allows it;
// fails_when=a shared (global) preset owned by someone else shows a delete button, which the API
// answers with 403 and the user sees "Failed to delete preset"; why_new=no test covered the gate;
// seam=none; no_claim=the API's own authorization (trends-presets.service.spec).
import React from 'react';
import { render, screen } from '@testing-library/react';
import TrendsPresetsTable, { canDeleteTrendsPreset } from '../TrendsPresetsTable';
import { PresetType, type TrendsPreset } from '@/lib/trends-presets';

const preset = (over: Partial<TrendsPreset>): TrendsPreset => ({
  id: 'p1', name: 'Heap trend', preset_type: PresetType.GENERIC, is_global: false,
  created_by: 'me', ...over,
} as TrendsPreset);

describe('canDeleteTrendsPreset', () => {
  it('lets the owner delete, global or not', () => {
    expect(canDeleteTrendsPreset(preset({}), 'me')).toBe(true);
    expect(canDeleteTrendsPreset(preset({ is_global: true }), 'me')).toBe(true);
  });
  it('refuses a shared preset owned by someone else', () => {
    expect(canDeleteTrendsPreset(preset({ is_global: true, created_by: 'other' }), 'me')).toBe(false);
  });
  it('refuses when the current user is not known yet', () => {
    expect(canDeleteTrendsPreset(preset({ created_by: undefined }), undefined)).toBe(false);
  });
});

it('renders no delete button on another user\'s shared preset', () => {
  render(
    <TrendsPresetsTable
      presets={[preset({ id: 'mine' }), preset({ id: 'theirs', name: 'Shared', is_global: true, created_by: 'other' })]}
      loading={false}
      currentUserId="me"
      onSelectPreset={jest.fn()}
      onDeletePreset={jest.fn()}
    />,
  );
  expect(screen.getAllByLabelText('Delete preset')).toHaveLength(1);
});
