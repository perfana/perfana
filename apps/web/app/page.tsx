'use client';

import { Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { RefreshCw } from 'lucide-react';
import { useDashboardData } from '@/hooks/useDashboardData';
import { StatisticsCards } from '@/components/dashboard/StatisticsCards';
import { AttentionSection } from '@/components/dashboard/AttentionSection';
import { ManagementSection } from '@/components/dashboard/ManagementSection';
import { TimePeriodSelector } from '@/components/dashboard/TimePeriodSelector';
import { useOrganizationContext } from '@/lib/contexts/organization-context';
import { Box, Tab, Tabs, Typography } from '@mui/material';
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
        {tab === 'management' ? <ManagementSection /> : <Overview organizationId={organizationId} />}
      </div>
    </>
  );
}

function Overview({ organizationId }: { organizationId: string | null }) {
  const {
    statistics,
    loading,
    error,
    timePeriod,
    setTimePeriod,
    customTimeRange,
    setCustomTimeRange,
    refresh,
  } = useDashboardData({
    organizationId,
  });

  if (loading && !statistics) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="text-center">
          <div className="mb-4 inline-flex h-12 w-12 animate-spin items-center justify-center rounded-full border-4 border-border border-t-primary"></div>
          <p className="text-muted-foreground">Loading dashboard...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="text-center">
          <div className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10">
            <span className="text-2xl">Warning</span>
          </div>
          <h2 className="mb-2 text-xl font-semibold text-foreground">Error Loading Dashboard</h2>
          <p className="mb-4 text-muted-foreground">{error}</p>
          <button
            onClick={refresh}
            className="inline-flex items-center rounded-lg bg-primary px-4 py-2 text-primary-foreground hover:bg-primary/90"
          >
            <RefreshCw className="mr-2 h-4 w-4" />
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      {/* Statistics, over the selected time period */}
      <div className="flex items-center justify-end mb-6">
        {/* Time Period Selector */}
        <TimePeriodSelector
          value={timePeriod}
          onChange={setTimePeriod}
          customTimeRange={customTimeRange}
          onCustomTimeRangeChange={setCustomTimeRange}
          onApplyCustomRange={refresh}
          loading={loading}
        />
      </div>

      {/* Statistics Cards */}
      {statistics && (
        <section className="mb-8">
          <StatisticsCards statistics={statistics} />
        </section>
      )}

      <AttentionSection />
    </>
  );
}
