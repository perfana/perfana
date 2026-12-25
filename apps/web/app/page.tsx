'use client';

import { Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useDashboardData } from '@/hooks/useDashboardData';
import { StatisticsCards } from '@/components/dashboard/StatisticsCards';
import { AttentionSection } from '@/components/dashboard/AttentionSection';
import { ManagementSection } from '@/components/dashboard/ManagementSection';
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
        <HomeTabs organizationId={currentOrganizationId} />
      </Suspense>
    </div>
  );
}

/** The tab is in the address, so that a link can open the Management tab. */
function HomeTabs({ organizationId }: { organizationId: string | null }) {
  const router = useRouter();
  const tab = useSearchParams().get('tab') === 'management' ? 'management' : 'overview';
  return (
    <>
      <Tabs
        value={tab}
        onChange={(_, value) => router.replace(value === 'management' ? '/?tab=management' : '/', { scroll: false })}
        aria-label="Home"
        sx={{ mb: 3, borderBottom: 1, borderColor: 'divider', '& .MuiTab-root': { textTransform: 'none', fontWeight: 600, fontSize: '0.95rem' } }}
      >
        <Tab value="overview" label="Overview" id="home-tab-overview" aria-controls="home-panel" />
        <Tab value="management" label="Management" id="home-tab-management" aria-controls="home-panel" />
      </Tabs>
      <div role="tabpanel" id="home-panel" aria-labelledby={`home-tab-${tab}`}>
        {tab === 'management' ? (
          <>
            <Statistics organizationId={organizationId} />
            <ManagementSection />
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
