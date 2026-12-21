import type { ConfigFormData } from './types';
import React, { useCallback, useRef } from 'react';
import { TestRun } from '@/types/test-runs';
import AnomalyDetectionCollapsedCard from './components/AnomalyDetectionCollapsedCard';
import AnomalyDetectionExpandedCard from './components/AnomalyDetectionExpandedCard';
import { useAnomalyDetection } from './hooks';
import { useAnomalyCommentView, type AnomalyFilters } from './hooks/useAnomalyCommentView';
import { useCommentItemFocus } from '../comments/CommentsContext';

interface DrillDownFilters {
  scenario?: string;
  transaction?: string;
  sampler?: string;
}

interface AnomalyDetectionSectionProps {
  testRun: TestRun | null;
  testRunId: string;
  anomalyExpanded: boolean;
  onAnomalyExpand: (tabIndex?: number) => void;
  activeTab?: number;
  onActiveTabChange?: (tabIndex: number) => void;
  conclusionFilter: string;
  setConclusionFilter: (value: string) => void;
  showToast: (message: string) => void;
  onTestRunUpdate?: (updatedTestRun: TestRun) => void;
  // Drill-down functionality
  hasDistributedTracing?: boolean;
  hasDynatrace?: boolean;
  onDrillDownToDistributedTracing?: (filters: DrillDownFilters) => void;
  onDrillDownToDynatrace?: (filters: DrillDownFilters) => void;
}

export default function AnomalyDetectionSection({
  testRun,
  testRunId,
  anomalyExpanded,
  onAnomalyExpand,
  activeTab: parentActiveTab,
  onActiveTabChange,
  conclusionFilter,
  setConclusionFilter,
  showToast,
  onTestRunUpdate,
  hasDistributedTracing = false,
  hasDynatrace = false,
  onDrillDownToDistributedTracing,
  onDrillDownToDynatrace,
}: AnomalyDetectionSectionProps) {
  const cardRef = useRef<HTMLDivElement>(null);

  const {
    // Data state
    anomalyData,
    summary,
    summaryLoading,
    loading,
    error,
    dsAdaptConclusion,
    trackedCount,
    // Tab state
    activeTab,
    setActiveTab,
    // Filter & pagination state
    page,
    setPage,
    rowsPerPage,
    setRowsPerPage,
    searchQuery,
    setSearchQuery,
    classificationFilter,
    setClassificationFilter,
    dashboardFilter,
    setDashboardFilter,
    panelFilter,
    setPanelFilter,
    // Sort state
    sortBy,
    sortDirection,
    diffSortMode,
    handleSortChange,
    handleDiffSortModeChange,
    // Row state
    expandedRows,
    trendsData,
    trendsLoading,
    // Drawer state
    drawerOpen,
    drawerData,
    drawerLoading,
    chartKey,
    // Config form state
    showConfigForm,
    configFormData,
    // Derived data
    filteredData,
    paginatedData,
    conclusionsForDropdown,
    classificationsForDropdown,
    dashboardsForDropdown,
    panelsForDropdown,
    // Ref
    pendingConclusionRef,
    // Handlers
    handleExpand,
    handleCollapse,
    handleRowToggle,
    handleDrawerToggle,
    handleConfigFormToggle,
    handleConfigSave,
    handleConfigRevert,
    handleDeleteAnomaly,
    handleAcceptResults,
    handleDenyResults,
    updateAdaptConfig,
    disableBaselineMode,
    fetchAnomalyData,
    hasActiveFilters,
    handleConclusionFilterChange,
    handleSearchChange,
    handleConclusionFilterForForm,
    handleClassificationFilterChange,
    handleDashboardFilterChange,
    handlePanelFilterChange,
    handleClearAllFilters,
    focusAnomalyRow,
  } = useAnomalyDetection({
    testRun,
    testRunId,
    anomalyExpanded,
    onAnomalyExpand,
    parentActiveTab,
    onActiveTabChange,
    conclusionFilter,
    setConclusionFilter,
    showToast,
    onTestRunUpdate,
    cardRef,
  });
  // A comment anchored to a metric row expands that row when opened.
  useCommentItemFocus('anomaly', focusAnomalyRow);
  // A comment on the card records its filters, and opening it puts them back.
  const applyFilters = useCallback((f: AnomalyFilters) => {
    setActiveTab(0);
    setConclusionFilter(f.conclusion);
    setClassificationFilter(f.classification);
    setDashboardFilter(f.dashboard);
    setPanelFilter(f.panel);
    setPage(0);
  }, [setActiveTab, setConclusionFilter, setClassificationFilter, setDashboardFilter, setPanelFilter, setPage]);
  useAnomalyCommentView({
    filters: { conclusion: conclusionFilter, classification: classificationFilter, dashboard: dashboardFilter, panel: panelFilter },
    applyFilters,
    showToast,
  });

  if (!anomalyExpanded) {
    return (
      <AnomalyDetectionCollapsedCard
        summary={summary}
        loading={summaryLoading}
        conclusionFilter={conclusionFilter}
        setConclusionFilter={handleConclusionFilterChange}
        onExpand={handleExpand}
        testRun={testRun}
        dsAdaptConclusion={dsAdaptConclusion}
      />
    );
  }

  return (
    <AnomalyDetectionExpandedCard
      testRun={testRun}
      testRunId={testRunId}
      data={anomalyData}
      loading={loading}
      error={error}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      trackedCount={trackedCount}
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
      conclusionFilter={conclusionFilter}
      onConclusionFilterChange={setConclusionFilter}
      classificationFilter={classificationFilter}
      onClassificationFilterChange={setClassificationFilter}
      page={page}
      rowsPerPage={rowsPerPage}
      onPageChange={(_, newPage) => setPage(newPage)}
      onRowsPerPageChange={(e) => setRowsPerPage(parseInt(e.target.value, 10))}
      expandedRows={expandedRows}
      onRowToggle={handleRowToggle}
      drawerOpen={drawerOpen}
      onDrawerToggle={handleDrawerToggle}
      drawerData={drawerData}
      drawerLoading={drawerLoading}
      trendsData={trendsData}
      trendsLoading={trendsLoading}
      chartKey={chartKey}
      showConfigForm={showConfigForm}
      onConfigFormToggle={handleConfigFormToggle}
      configFormData={configFormData}
      // The component tree below carries the config payload as `unknown` (its several
      // declarations disagree on which threshold fields are nullable). Narrow once here.
      onConfigSave={(rowKey, data, scope) =>
        handleConfigSave(rowKey, data as ConfigFormData, scope)
      }
      onConfigRevert={handleConfigRevert}
      onAcceptResults={handleAcceptResults}
      onDenyResults={handleDenyResults}
      updateAdaptConfig={updateAdaptConfig}
      disableBaselineMode={disableBaselineMode}
      onCollapse={handleCollapse}
      showToast={showToast}
      onRefreshAnomalyData={fetchAnomalyData}
      onDeleteAnomaly={handleDeleteAnomaly}
      pendingConclusionRef={pendingConclusionRef}
      cardRef={cardRef}
      conclusionsForDropdown={conclusionsForDropdown}
      classificationsForDropdown={classificationsForDropdown}
      filteredData={filteredData}
      handleSearchChange={handleSearchChange}
      handleConclusionFilterChange={handleConclusionFilterForForm}
      handleClassificationFilterChange={handleClassificationFilterChange}
      dashboardFilter={dashboardFilter}
      handleDashboardFilterChange={handleDashboardFilterChange}
      panelFilter={panelFilter}
      handlePanelFilterChange={handlePanelFilterChange}
      dashboardsForDropdown={dashboardsForDropdown}
      panelsForDropdown={panelsForDropdown}
      hasActiveFilters={hasActiveFilters}
      onClearAllFilters={handleClearAllFilters}
      paginatedData={paginatedData}
      toggleRowExpanded={handleRowToggle}
      sortBy={sortBy}
      sortDirection={sortDirection}
      diffSortMode={diffSortMode}
      onSortChange={handleSortChange}
      onDiffSortModeChange={handleDiffSortModeChange}
      hasDistributedTracing={hasDistributedTracing}
      hasDynatrace={hasDynatrace}
      onDrillDownToDistributedTracing={onDrillDownToDistributedTracing}
      onDrillDownToDynatrace={onDrillDownToDynatrace}
    />
  );
}
