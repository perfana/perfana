// Value: protects=each root cause row says whether it is a likely cause, where its slowdown sits (own processing
// or child spans) and what its share of the slowdown counts; fails_when=the verdict or the explanation is read
// from the wrong field, or the 50% own-share split drifts from the API's; why_new=the row showed three confidence
// signals and a "Contribution" that reads as a share of 100% but overlaps; seam=none (pure render of the list);
// no_claim=whether the API's numbers are right
import React from 'react';
import { render, screen } from '@testing-library/react';
import { RootCausesList, describeWhereTimeWent, formatDelta, ownShareOfIncrease } from '../RootCausesList';
import type { RootCauseAnalysis } from '@/lib/trace-analysis-api';

const base: RootCauseAnalysis = {
  spanName: 'get',
  serviceName: 'remote',
  durationIncrease: 60.53,
  percentIncrease: 1007.2,
  selfDurationIncrease: 1.37,
  selfPercentIncrease: 209.8,
  isLikelyRootCause: true,
  confidence: 'high',
  explanation: 'API wording, not shown',
  contributionToTotalIncrease: 87,
  depth: 1,
};

describe('describeWhereTimeWent', () => {
  it('says the slowdown is in the children when own time barely moved', () => {
    expect(describeWhereTimeWent(base)).toBe('Most of its slowdown is in the child spans it calls.');
  });

  it('says the slowdown is in its own processing when own time is most of it', () => {
    expect(
      describeWhereTimeWent({ durationIncrease: 56.63, selfDurationIncrease: 56.63 })
    ).toBe('Most of its slowdown is in its own processing.');
  });

  it('says its own time did not grow when there is no self increase', () => {
    expect(
      describeWhereTimeWent({ durationIncrease: 69.54, selfDurationIncrease: 0 })
    ).toBe('Its own time did not grow. Its slowdown comes from the child spans it calls.');
  });

  it('splits at half of the duration increase, as the API does', () => {
    expect(ownShareOfIncrease({ durationIncrease: 10, selfDurationIncrease: 5 })).toBe(0.5);
    expect(ownShareOfIncrease({ durationIncrease: 0, selfDurationIncrease: 5 })).toBe(0);
  });
});

describe('RootCausesList', () => {
  it('gives a likely cause its verdict and confidence in one label', () => {
    render(<RootCausesList rootCauses={[base]} />);
    expect(screen.getByText('Likely cause · high confidence')).toBeInTheDocument();
    expect(screen.queryByText('Not a likely cause')).not.toBeInTheDocument();
  });

  it('labels a span whose own time did not grow as not a likely cause', () => {
    render(
      <RootCausesList
        rootCauses={[
          {
            ...base,
            spanName: 'get /remote/call-many',
            depth: 0,
            selfDurationIncrease: 0,
            selfPercentIncrease: 0,
            isLikelyRootCause: false,
            confidence: 'low',
            contributionToTotalIncrease: 100,
          },
        ]}
      />
    );
    expect(screen.getByText('Not a likely cause')).toBeInTheDocument();
    expect(
      screen.getByText('Its own time did not grow. Its slowdown comes from the child spans it calls.')
    ).toBeInTheDocument();
    expect(screen.getByText('Share of slowdown:')).toBeInTheDocument();
  });

  it('names the numbers by what they measure, per call', () => {
    render(<RootCausesList rootCauses={[base]} />);
    expect(screen.getByText(/Avg duration:/)).toBeInTheDocument();
    expect(screen.getByText(/Avg own time:/)).toBeInTheDocument();
    expect(screen.queryByText(/Contribution:/)).not.toBeInTheDocument();
  });

  it('shows a negative own-time change with one minus sign, not "+-"', () => {
    render(
      <RootCausesList
        rootCauses={[{ ...base, selfDurationIncrease: -2.27, selfPercentIncrease: -41.7 }]}
      />
    );
    const text = screen.getByText(/Avg own time:/).textContent ?? '';
    expect(text).toContain('-2.27ms');
    expect(text).toContain('-41.7%');
    expect(text).not.toContain('+-');
  });
});

describe('formatDelta', () => {
  it('signs positive values and carries the minus on negative ones', () => {
    expect(formatDelta(2.5, 2)).toBe('+2.50');
    expect(formatDelta(0, 1)).toBe('+0.0');
    expect(formatDelta(-2.27, 2)).toBe('-2.27');
  });
});
