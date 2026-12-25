'use client';

import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAttention } from '@/hooks/useAttention';
import { useDashboardData } from '@/hooks/useDashboardData';
import { StatisticsCards } from '@/components/dashboard/StatisticsCards';
import { AttentionSection } from '@/components/dashboard/AttentionSection';
import { ReportingSection } from '@/components/dashboard/ReportingSection';
import { TimePeriodSelector } from '@/components/dashboard/TimePeriodSelector';
import { useOrganizationContext } from '@/lib/contexts/organization-context';
import { Alert, Box, Button, Skeleton, Tab, Tabs, Typography } from '@mui/material';
import { Business } from '@mui/icons-material';
import { NoOrganizationMembership } from '@/components/NoOrganizationMembership';

export default function HomePage() {
  const { currentOrganizationId, isReady, isSelectorReadOnly, hasNoOrganizations } = useOrganizationContext();

  if (hasNoOrganizations) {
    return <NoOrganizationMembership />;
  }

  // Show prompt if org selection is required but not yet made
  // (read-only users are auto-selected, so they skip this)
  if (!isSelectorReadOnly && !isReady) {
    return (
      <Box sx={{ display: 'flex', minHeight: '60vh', alignItems: 'center', justifyContent: 'center' }}>
        <Box sx={{ textAlign: 'center' }}>
          <Business sx={{ fontSize: 48, color: 'text.secondary', mb: 2 }} />
          <Typography variant="h6" color="text.secondary" gutterBottom>
            Select an organization
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Choose an organization from the sidebar to view dashboard data.
          </Typography>
        </Box>
      </Box>
    );
  }

  return (
    <div className="p-6">
      <Suspense>
        <HomeTabs key={currentOrganizationId} organizationId={currentOrganizationId} />
      </Suspense>
    </div>
  );
}

type HomeTab = 'new' | 'reporting';

/**
 * "What's new" is there only while something is; otherwise Home is the Reporting tab. The tab is in
 * the address, so that a link can open Reporting.
 */
function HomeTabs({ organizationId }: { organizationId: string | null }) {
  const router = useRouter();
  const requested = useSearchParams().get('tab');
  const { data, isError, count } = useAttention();
  // An error has its message and Retry on What's new.
  const hasNews = data ? count > 0 : isError;
  // Chosen once: an item that arrives later adds the tab, and does not take the reader to it.
  const [landing, setLanding] = useState<HomeTab | null>(null);
  if (landing === null && (data || isError)) setLanding(hasNews ? 'new' : 'reporting');

  if (landing === null && requested !== 'reporting') {
    return <Skeleton variant="rounded" height={320} />;
  }
  const tab: HomeTab = hasNews && (requested ?? landing) === 'new' ? 'new' : 'reporting';
  return (
    <>
      <Tabs
        value={tab}
        onChange={(_, value: HomeTab) => router.replace(`/?tab=${value}`, { scroll: false })}
        aria-label="Home"
        sx={{ mb: 3, borderBottom: 1, borderColor: 'divider', '& .MuiTab-root': { textTransform: 'none', fontWeight: 600, fontSize: '0.95rem' } }}
      >
        {hasNews && (
          <Tab value="new" label={count > 0 ? `What's new (${count})` : "What's new"} id="home-tab-new" aria-controls="home-panel" />
        )}
        <Tab value="reporting" label="Reporting" id="home-tab-reporting" aria-controls="home-panel" />
      </Tabs>
      <div role="tabpanel" id="home-panel" aria-labelledby={`home-tab-${tab}`}>
        {tab === 'reporting' ? (
          <>
            <Statistics organizationId={organizationId} />
            <ReportingSection />
          </>
        ) : (
          <AttentionSection />
        )}
      </div>
    </>
  );
}

/** The totals over the selected time period. */
function Statistics({ organizationId }: { organizationId: string | null }) {
  const { statistics, loading, error, timePeriod, setTimePeriod, customTimeRange, setCustomTimeRange, refresh } =
    useDashboardData({ organizationId });

  return (
    <Box component="section" aria-label="Statistics" sx={{ mb: 5 }}>
      <Box sx={{ display: 'flex', justifyContent: 'flex-end', mb: 3 }}>
        <TimePeriodSelector
          value={timePeriod}
          onChange={setTimePeriod}
          customTimeRange={customTimeRange}
          onCustomTimeRangeChange={setCustomTimeRange}
          onApplyCustomRange={refresh}
          loading={loading}
        />
      </Box>
      {error ? (
        <Alert severity="error" action={<Button size="small" color="inherit" onClick={refresh}>Retry</Button>}>
          Could not load the statistics: {error}
        </Alert>
      ) : statistics ? (
        <StatisticsCards statistics={statistics} />
      ) : (
        <Skeleton variant="rounded" height={180} />
      )}
    </Box>
  );
}
