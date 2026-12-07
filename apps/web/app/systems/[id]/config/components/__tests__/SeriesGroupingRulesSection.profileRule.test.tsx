import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import SeriesGroupingRulesSection from '../SeriesGroupingRulesSection';
import { listRules, updateRule } from '@/lib/api/series-grouping';

jest.mock('@/lib/api/series-grouping', () => ({
  listRules: jest.fn(),
  updateRule: jest.fn(),
  deleteRule: jest.fn(),
}));
jest.mock('@/components/series-grouping/useCopyTargets', () => ({
  useCopyTargets: () => ({ targets: [], loading: false, error: null }),
}));
jest.mock('@/components/series-grouping/SeriesGroupingDialog', () => ({
  __esModule: true,
  default: () => null,
}));

const mockList = listRules as jest.MockedFunction<typeof listRules>;
const mockUpdate = updateRule as jest.MockedFunction<typeof updateRule>;

const profileRule = (extra: Record<string, unknown> = {}) =>
  ({
    id: 'rule-1',
    systemUnderTestId: 'sut-1',
    testEnvironment: 'prod',
    workload: 'peak',
    applicationDashboardId: 'dash-1',
    panelId: null,
    preset: 'k8s-pod',
    pattern: null,
    replacement: '',
    aggregations: ['avg'],
    enabled: true,
    origin: 'profile',
    profileRuleId: 'prof-rule-1',
    updatedBy: null,
    createdAt: '',
    updatedAt: '',
    ...extra,
  }) as never;

function renderSection() {
  return render(
    <SeriesGroupingRulesSection
      systemId="sut-1"
      environment="prod"
      workload="peak"
      dashboard={{ id: 'dash-1', dashboard_label: 'Kubernetes', dashboard_uid: 'k8s-pods' }}
    />,
  );
}

async function tooltipFor(label: string): Promise<string> {
  const trigger = await screen.findByText(label);
  await userEvent.hover(trigger);
  const tip = await screen.findByRole('tooltip');
  return tip.textContent ?? '';
}

describe('SeriesGroupingRulesSection — rules from a profile', () => {
  beforeEach(() => jest.clearAllMocks());

  // Every save through the rules API stamps updated_by, which is what detaches a provisioned row
  // (apps/api/src/modules/profiles/provisioned-grouping-rules.ts). The switch is such a save, so the
  // tooltip must not offer switching off as a way to stay in step with the profile.
  it('says switching an owned profile rule off detaches it, rather than recommending it as the safe edit', async () => {
    mockList.mockResolvedValue([profileRule()]);
    renderSection();
    const text = await tooltipFor('From profile');
    expect(text).toMatch(/switching it off included, detaches it/);
    expect(text).not.toMatch(/disable it instead/);
  });

  it('describes an edited profile rule as no longer following the profile', async () => {
    mockList.mockResolvedValue([profileRule({ updatedBy: 'user-1', enabled: false })]);
    renderSection();
    expect(await tooltipFor('From profile (edited)')).toMatch(/profile changes no longer reach it/);
  });

  it('switching a profile rule off sends only `enabled`, and the row then reads as edited', async () => {
    mockList.mockResolvedValue([profileRule()]);
    mockUpdate.mockResolvedValue(profileRule({ enabled: false, updatedBy: 'user-1' }));
    renderSection();
    await userEvent.click(await screen.findByLabelText(/Enabled:/));
    expect(mockUpdate).toHaveBeenCalledWith('rule-1', { enabled: false });
    await waitFor(() => expect(screen.getByText('From profile (edited)')).toBeInTheDocument());
  });
});
