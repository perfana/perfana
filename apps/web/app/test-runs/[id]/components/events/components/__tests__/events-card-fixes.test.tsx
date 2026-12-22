// Value: protects=the Events card's collapsed summary names the NEWEST event (the API returns
// oldest first), the Create dialog's default timestamp is the user's own wall clock, and alert
// events link to Grafana for unified alerting too; fails_when=events[0] is read as "most recent",
// toISOString().slice(0,16) feeds the datetime-local field, or the link is gated on source
// 'grafana' alone; seam=pure render + helpers; no_claim=the API's ordering itself.
import React from 'react';
import { render, screen } from '@testing-library/react';
import EventsCollapsedView from '../EventsCollapsedView';
import { toDateTimeLocalValue } from '../CreateEventDialog';
import { getAlertLink } from '../EventsList';
import type { PerfanaEvent } from '@/lib/events';
import type { TestRun } from '@/types/test-runs';

const ev = (over: Partial<PerfanaEvent>): PerfanaEvent => ({
  id: over.id ?? 'e',
  title: 'event',
  systemUnderTestId: 's',
  testEnvironment: 'acc',
  timestamp: '2026-01-01T10:00:00Z',
  source: 'manual',
  createdAt: '',
  updatedAt: '',
  ...over,
});

describe('EventsCollapsedView', () => {
  it('names the last event of the ascending list as the most recent', () => {
    render(<EventsCollapsedView loading={false} events={[
      ev({ id: '1', title: 'Oldest deploy', timestamp: '2026-01-01T09:00:00Z' }),
      ev({ id: '2', title: 'Newest deploy', timestamp: '2026-01-01T11:00:00Z' }),
    ]} />);
    expect(screen.getByText('Newest deploy')).toBeInTheDocument();
    expect(screen.queryByText('Oldest deploy')).not.toBeInTheDocument();
  });

  it('tells the user how to add the first event when there is none', () => {
    render(<EventsCollapsedView loading={false} events={[]} />);
    expect(screen.getByText(/No events yet/)).toBeInTheDocument();
  });
});

describe('toDateTimeLocalValue', () => {
  it('formats the local wall clock, not UTC', () => {
    const d = new Date(2026, 2, 5, 7, 4, 59); // local time
    expect(toDateTimeLocalValue(d)).toBe('2026-03-05T07:04');
    // Round-trips through the field the way the dialog reads it back.
    expect(new Date(toDateTimeLocalValue(d)).getTime()).toBe(new Date(2026, 2, 5, 7, 4).getTime());
  });
});

describe('getAlertLink', () => {
  it('links a unified-alerting (alertmanager) event to its Grafana panel', () => {
    expect(getAlertLink(ev({ source: 'alertmanager', alertMetadata: { panelUrl: 'https://g/d/x?viewPanel=2' } })))
      .toBe('https://g/d/x?viewPanel=2');
  });

  it('falls back to the dashboard URL for an alertmanager event without a panel', () => {
    expect(getAlertLink(ev({ source: 'alertmanager', alertMetadata: { dashboardUrl: 'https://g/d/x' } })))
      .toBe('https://g/d/x');
  });

  it('offers no link for a plain Prometheus alert, whose only URL is not Grafana', () => {
    expect(getAlertLink(ev({ source: 'alertmanager', alertMetadata: { generatorUrl: 'https://prom/graph' } })))
      .toBeNull();
  });

  it('keeps legacy Grafana alerts linking to the panel, then the rule', () => {
    expect(getAlertLink(ev({ source: 'grafana', alertMetadata: { ruleUrl: 'https://g/alerting/1' } })))
      .toBe('https://g/alerting/1');
  });

  it('opens the dashboard on the series that fired, from the alert labels', () => {
    const link = getAlertLink(ev({
      source: 'alertmanager',
      tags: [
        'alertname=High HTTP connection pool usage',
        'grafana_folder=Perfana demo alerts',
        'system_under_test=PerfanaWebshop',
        'test_environment=acc',
        'service=afterburner-fe',
        'httpclient=afterburner-http-client',
        'severity=warning',
      ],
      alertMetadata: {
        panelUrl: 'http://localhost:3000/d/spring-boot-kubernetes-httpconpool-mimir?from=1&orgId=1&to=2&viewPanel=106',
      },
    }));
    const url = new URL(link!);
    expect(url.pathname).toBe('/d/spring-boot-kubernetes-httpconpool-mimir');
    expect(url.searchParams.get('viewPanel')).toBe('106');
    expect(url.searchParams.get('from')).toBe('1');
    expect(url.searchParams.get('var-system_under_test')).toBe('PerfanaWebshop');
    expect(url.searchParams.get('var-test_environment')).toBe('acc');
    expect(url.searchParams.get('var-service')).toBe('afterburner-fe');
    expect(url.searchParams.has('var-alertname')).toBe(false);
    expect(url.searchParams.has('var-grafana_folder')).toBe(false);
  });

  it('keeps a variable the URL already sets and leaves a rule page alone', () => {
    const link = getAlertLink(ev({
      source: 'alertmanager',
      tags: ['service=afterburner-fe', 'value=with=equals'],
      alertMetadata: { panelUrl: 'https://g/d/x?var-service=afterburner-be&viewPanel=2' },
    }));
    const url = new URL(link!);
    expect(url.searchParams.getAll('var-service')).toEqual(['afterburner-be']);
    expect(url.searchParams.get('var-value')).toBe('with=equals');
    expect(getAlertLink(ev({ source: 'grafana', tags: ['service=fe'], alertMetadata: { ruleUrl: 'https://g/alerting/1' } })))
      .toBe('https://g/alerting/1');
  });

  it("opens on the run's time range: start to end, or to now while it runs", () => {
    const event = ev({
      source: 'alertmanager',
      alertMetadata: { panelUrl: 'http://localhost:3000/d/x?from=1797962650000&orgId=1&to=1797966250006&viewPanel=106' },
    });
    const finished = new URL(getAlertLink(event, {
      start_time: '2026-12-22T19:03:00Z', end_time: '2026-12-22T19:13:00Z', completed: true,
    } as unknown as TestRun)!);
    expect(finished.searchParams.get('from')).toBe(String(Date.parse('2026-12-22T19:03:00Z')));
    expect(finished.searchParams.get('to')).toBe(String(Date.parse('2026-12-22T19:13:00Z')));
    expect(finished.searchParams.get('viewPanel')).toBe('106');

    const running = new URL(getAlertLink(event, {
      start_time: '2026-12-22T19:03:00Z', end_time: '2026-12-22T19:06:30Z', completed: false,
    } as unknown as TestRun)!);
    expect(running.searchParams.get('to')).toBe('now');

    // Without a run, or with one not yet started, Grafana's own range stays.
    expect(new URL(getAlertLink(event)!).searchParams.get('from')).toBe('1797962650000');
    expect(new URL(getAlertLink(event, { start_time: null } as unknown as TestRun)!).searchParams.get('to'))
      .toBe('1797966250006');
  });

  it('refuses a non-http URL and manual events', () => {
    expect(getAlertLink(ev({ source: 'grafana', alertMetadata: { panelUrl: 'javascript:alert(1)' } }))).toBeNull();
    expect(getAlertLink(ev({ source: 'manual', alertMetadata: { panelUrl: 'https://g' } }))).toBeNull();
  });
});
