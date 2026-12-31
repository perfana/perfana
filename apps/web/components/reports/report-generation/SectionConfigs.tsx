'use client';

/**
 * Section Configuration Forms
 *
 * Provides configuration UI for each report section type
 */

import { useState, useEffect, useMemo } from 'react';
import { Autocomplete, Box, Chip, TextField, Select, MenuItem, FormControlLabel, Switch, Typography, Button, Tooltip, FormControl, InputLabel, Checkbox, IconButton, ListItemText, OutlinedInput } from '@mui/material';
import VisibilityIcon from '@mui/icons-material/Visibility';
import DeleteIcon from '@mui/icons-material/Delete';
import SectionPreviewModal from './SectionPreviewModal';
import dynamic from 'next/dynamic';
import { authenticatedFetch } from '@/lib/api';
import { fetchLokiRunSummary } from '@/lib/loki';
import { fetchEsRunSummary } from '@/lib/elasticsearch';
import { fetchTracingServices, type TracingService } from '@/lib/distributed-tracing';
import type { ReportSectionType, ReportSectionConfig } from '@/lib/api/reports';
import { REPORT_LIMITS } from '@/lib/api/reports';
import { GraphPresetsAPI, type GraphPreset } from '@/lib/graph-presets';
import { TrendsPresetsAPI, type TrendsPreset } from '@/lib/trends-presets';
import { ComparePresetsAPI, presetBaselineLabel, type ComparePreset } from '@/lib/compare-presets';
import { BaselineRunSelect, CONTROL_GROUP_BASELINE, useBaselineCandidates } from './BaselineRunSelect';
import { MetricSelectionCascade, useSourceDashboards } from './MetricSelectionCascade';
import { TEXT_BLOCK_MARKDOWN_DEFAULT } from '@perfana/shared/utils';
import { MarkdownField } from './MarkdownField';
import { useSectionTitle } from './SectionTitleContext';
import {
  assignSectionAnchors,
  findAnchorProblems,
  hasReportVariable,
  rawSlugOf,
  SECTION_ANCHOR_PREFIX,
} from '@perfana/shared/utils';
import { SECTION_RENDER_TITLES, isLinkableSection, DEFAULT_DYNATRACE_HOST_COLUMNS, type DynatraceHostColumn } from '@perfana/shared/types';
import { COMMENT_CARD_KEYS, COMMENT_CARD_LABELS, commentsSectionLayout, type CommentCardKey, type CommentsSectionLayout } from '@perfana/shared/constants/comment-cards';

// Dynamically import preview components to reduce initial bundle size
const ApdexSectionPreview = dynamic(() => import('./preview/ApdexSectionPreview'), { ssr: false });
const HtmlSectionPreview = dynamic(() => import('./preview/HtmlSectionPreview'), { ssr: false });


/**
 * The title a section actually renders under, which is also what its anchor is
 * slugged from.
 *
 * DB-stored templates can carry a `type` this build doesn't know (see
 * GenerateReportDialog's `SECTION_CONFIG[section.type] ?? {...}` guard for the same
 * case), so SECTION_RENDER_TITLES[s.type] can be undefined here. Fall back to the
 * type itself, matching the API's ReportUtilsService.getSectionTitle exactly — this
 * must never produce undefined, since MarkdownField calls `.trim()` on every title
 * on every render (not just when the link picker opens).
 *
 * Shared by `buildLinkTargets` and `findSectionAnchorWarnings` so the title the
 * picker links to is always the title the warning is computed from.
 */
export function effectiveSectionTitle(s: ReportSectionConfig): string {
  return s.title || SECTION_RENDER_TITLES[s.type] || s.type;
}

/**
 * The linkable sections, in the order the report renders them.
 *
 * Per `isLinkableSection` (see packages/shared/src/types/reports.types.ts): a
 * header is the report's title block at the very top, so linking to it is
 * pointless; an index linking to an index is circular noise; and an UNTITLED
 * text block renders as bare prose with no heading to land on — title it and it
 * becomes a target like any other. Anything excluded here has no anchor at all,
 * so it can neither be linked to nor collide with something that can.
 */
function linkableInOrder(allSections: ReportSectionConfig[]): ReportSectionConfig[] {
  return allSections
    .filter((s) => isLinkableSection(s))
    .sort((a, b) => a.order - b.order);
}

/**
 * Link targets a MarkdownField's toolbar can offer, using the same
 * effective-title rule the API applies when it renders the report, so the
 * anchor computed here always matches the `id` the API stamps onto the
 * rendered heading.
 */
export function buildLinkTargets(
  allSections: ReportSectionConfig[] = [],
): { title: string; anchor: string }[] {
  const targets = linkableInOrder(allSections);
  const anchors = assignSectionAnchors(targets, effectiveSectionTitle, (s) => s.type);

  return targets.map((s) => ({
    title: effectiveSectionTitle(s),
    anchor: anchors.get(s) as string,
  }));
}

/**
 * Per-section anchor warnings, keyed by the section object itself.
 *
 * The API already detects both hazards at generation time, but it can only
 * write them to a server log — the author editing the report never sees them
 * and gets a plausible-looking report whose index has two entries pointing at
 * the same place. This surfaces the same `findAnchorProblems` result in the one
 * place the author can act on it: the Section Title field.
 *
 * Filtering and titling go through the same helpers `buildLinkTargets` uses, so
 * a warning can never describe a section the picker links to differently.
 */
export function findSectionAnchorWarnings(
  allSections: ReportSectionConfig[] = [],
): Map<ReportSectionConfig, string> {
  const targets = linkableInOrder(allSections);
  const { slugCollisions, titlelessSections } = findAnchorProblems(
    targets,
    effectiveSectionTitle,
    (s) => s.type,
  );

  const warnings = new Map<ReportSectionConfig, string>();
  const collided = new Set(slugCollisions);

  for (const s of targets) {
    const raw = rawSlugOf(effectiveSectionTitle(s));
    if (raw && collided.has(raw)) {
      warnings.set(
        s,
        `Another section has the same link target (#${SECTION_ANCHOR_PREFIX}${raw}). ` +
          'Links to it may land on the wrong one — give one of them a distinct title.',
      );
    }
  }

  // Set second: a titleless section is never in `slugCollisions` (it has no
  // real slug to collide with), but the advice differs and must not be
  // overwritten by the collision text if that ever changes.
  for (const s of titlelessSections) {
    warnings.set(
      s,
      'This title produces no link target, so the anchor falls back to the section ' +
        'type and shifts if sections are added, removed or reordered. Include a Latin ' +
        'letter or digit to give it a stable link.',
    );
  }

  return warnings;
}

// ==================== Shared Section Config Shell ====================

interface SectionConfigShellProps {
  /** Modal title, e.g. "Apdex Score" */
  sectionTitle: string;
  /** Human-readable type label shown in the modal chip, e.g. "Apdex" */
  sectionType: string;
  /** API section type used by the generic server-rendered HTML preview */
  previewType: ReportSectionType;
  /** Current section config — config only; accompanying text is separate */
  previewConfig: object;
  /**
   * Accompanying text. Omit both this and onTextChange to render no text
   * editor — text_block sections, whose Content field already is the text.
   */
  text?: string;
  onTextChange?: (text: string) => void;
  testRunId?: string;
  allSections?: ReportSectionConfig[];
  /** Extra per-form condition that disables the preview button */
  previewDisabled?: boolean;
  /** Tooltip shown when previewDisabled is true */
  previewDisabledReason?: string;
  /** Bespoke preview content; defaults to the server-rendered HTML preview */
  previewContent?: React.ReactNode;
  children?: React.ReactNode;
}

/**
 * Shared wrapper that gives every section config form the same affordances:
 * the form's own fields, an accompanying-text editor and a "Preview Section"
 * button that opens the preview modal.
 */
function SectionConfigShell({
  sectionTitle,
  sectionType,
  previewType,
  previewConfig,
  text,
  onTextChange,
  testRunId,
  allSections,
  previewDisabled = false,
  previewDisabledReason,
  previewContent,
  children,
}: SectionConfigShellProps) {
  const [previewOpen, setPreviewOpen] = useState(false);

  // The title the author typed for THIS section, not the section type's name —
  // the preview renders a real section, so it needs the real title.
  const authoredTitle = useSectionTitle();

  const linkTargets = useMemo(() => buildLinkTargets(allSections), [allSections]);

  // Local draft of the text so typing doesn't propagate to the parent (and
  // re-render every section card) on each keystroke; committed on blur and
  // before opening the preview modal.
  const [localText, setLocalText] = useState(text ?? '');

  // Sync the draft when the text changes externally (e.g. saved from the
  // preview modal).
  useEffect(() => {
    setLocalText(text ?? '');
  }, [text]);

  const commitText = () => {
    if (onTextChange && localText !== (text ?? '')) {
      onTextChange(localText);
    }
  };

  const disabled = !testRunId || previewDisabled;
  const disabledReason = !testRunId
    ? 'Select a test run to enable preview'
    : previewDisabledReason || 'Preview is not available for the current configuration';

  return (
    <>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        {children}

        {/* Accompanying text — same editor as the text block body, so every
            section gets the formatting toolbar and preview. */}
        {onTextChange && (
          <MarkdownField
            label="Text"
            value={localText}
            onChange={setLocalText}
            onBlur={commitText}
            placeholder="Write the text that accompanies this section, or use the buttons above to format it"
            rows={4}
            maxLength={REPORT_LIMITS.MAX_SECTION_TEXT_LENGTH}
            helperText={`${localText.length} / ${REPORT_LIMITS.MAX_SECTION_TEXT_LENGTH} characters`}
            linkTargets={linkTargets}
          />
        )}

        {/* Preview Button */}
        <Tooltip title={disabled ? disabledReason : ''} arrow>
          <Box component="span" sx={{ display: 'block' }}>
            <Button
              variant="outlined"
              startIcon={<VisibilityIcon />}
              onClick={() => {
                // Commit any in-progress draft so the preview payload includes
                // the latest text.
                commitText();
                setPreviewOpen(true);
              }}
              fullWidth
              disabled={disabled}
              sx={{
                textTransform: 'none',
                fontWeight: 600,
                borderColor: 'primary.main',
                color: 'primary.main',
                py: 1.5,
                '&:hover': {
                  borderColor: 'primary.dark',
                  bgcolor: 'rgba(25, 118, 210, 0.04)',
                },
                '&.Mui-disabled': {
                  borderColor: 'rgba(0, 0, 0, 0.12)',
                  color: 'rgba(0, 0, 0, 0.26)',
                },
              }}
            >
              Preview Section
            </Button>
          </Box>
        </Tooltip>
      </Box>

      {/* Preview Modal */}
      <SectionPreviewModal
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        sectionTitle={sectionTitle}
        sectionType={sectionType}
        testRunId={testRunId}
        initialText={localText}
        onSaveText={onTextChange}
        linkTargets={linkTargets}
      >
        {previewContent ?? (
          <HtmlSectionPreview
            testRunId={testRunId}
            sectionType={previewType}
            config={previewConfig}
            text={localText}
            title={authoredTitle}
          />
        )}
      </SectionPreviewModal>
    </>
  );
}

// ==================== Header Section Config ====================

/** @public */
export interface HeaderConfig {
  text?: string;
  level?: number;
}

interface HeaderConfigFormProps {
  config: HeaderConfig;
  onChange: (config: HeaderConfig) => void;
  text?: string;
  onTextChange: (text: string) => void;
  testRunId?: string;
  allSections?: ReportSectionConfig[];
}

/**
 * The preview dialog's title. A `{perfana-…}` value only resolves on the server, so a text holding
 * one would read as raw placeholder syntax above a preview showing the real value.
 */
export function headerPreviewTitle(text: string | undefined): string {
  return !text || hasReportVariable(text) ? 'Header' : text;
}

export function HeaderConfigForm({ config, onChange, text, onTextChange, testRunId, allSections }: HeaderConfigFormProps) {
  return (
    <SectionConfigShell
      sectionTitle={headerPreviewTitle(config.text)}
      sectionType="Header"
      previewType="header"
      previewConfig={config}
      text={text}
      onTextChange={onTextChange}
      testRunId={testRunId}
      allSections={allSections}
    >
      <TextField
        label="Header Text"
        value={config.text || ''}
        onChange={(e) => onChange({ ...config, text: e.target.value })}
        fullWidth
        size="small"
      />
      <Box>
        <Typography variant="caption" color="text.secondary" gutterBottom>
          Header Level (H1-H6)
        </Typography>
        <Select
          value={config.level || 1}
          onChange={(e) => onChange({ ...config, level: Number(e.target.value) })}
          fullWidth
          size="small"
        >
          <MenuItem value={1}>H1 - Largest</MenuItem>
          <MenuItem value={2}>H2</MenuItem>
          <MenuItem value={3}>H3</MenuItem>
          <MenuItem value={4}>H4</MenuItem>
          <MenuItem value={5}>H5</MenuItem>
          <MenuItem value={6}>H6 - Smallest</MenuItem>
        </Select>
      </Box>
    </SectionConfigShell>
  );
}

// ==================== Index Section Config ====================

interface IndexConfigFormProps {
  text?: string;
  onTextChange: (text: string) => void;
  testRunId?: string;
  allSections?: ReportSectionConfig[];
}

// The index carries no configuration of its own — its entry list is built
// automatically from the report's other linkable sections (see
// IndexRenderer / ReportHtmlCompilerService). The only thing an author can
// set is its accompanying text, so this is the shared shell with no extra
// fields — do not add config controls here without a corresponding renderer
// change.
export function IndexConfigForm({ text, onTextChange, testRunId, allSections }: IndexConfigFormProps) {
  return (
    <SectionConfigShell
      sectionTitle="Index"
      sectionType="Index"
      previewType="index"
      previewConfig={{}}
      text={text}
      onTextChange={onTextChange}
      testRunId={testRunId}
      allSections={allSections}
    />
  );
}

// ==================== Text Block Section Config ====================

/** @public */
export interface TextBlockConfig {
  content?: string;
  fontSize?: number;
  markdown?: boolean;
  alignment?: 'left' | 'center' | 'right' | 'justify';
}

interface TextBlockConfigFormProps {
  config: TextBlockConfig;
  onChange: (config: TextBlockConfig) => void;
  testRunId?: string;
  allSections?: ReportSectionConfig[];
}

// Matches the header's icon buttons: small type, no outline, a hover tint.
const TOOLBAR_FIELD_SX = {
  fontSize: '0.8125rem',
  borderRadius: 1,
  '& .MuiInputBase-input, & .MuiSelect-select': { py: 0.5, px: 1 },
  '&:hover': { bgcolor: 'action.hover' },
} as const;

// Keeps what is being typed apart from the stored size. Writing Number('') (0) into
// the config and showing `size || 11` snapped a cleared box back to 11 before the
// next digit could land. Only a number is written up; an emptied box shows the
// stored size again on blur.
function FontSizeField({ value, onCommit }: { value: number; onCommit: (size: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => {
    setDraft(String(value));
  }, [value]);
  return (
    <TextField
      variant="standard"
      type="number"
      value={draft}
      onChange={(e) => {
        setDraft(e.target.value);
        if (e.target.value !== '' && Number.isFinite(Number(e.target.value))) onCommit(Number(e.target.value));
      }}
      onBlur={() => setDraft(String(value))}
      slotProps={{ input: { disableUnderline: true } }}
      sx={{ width: 40, ...TOOLBAR_FIELD_SX }}
      inputProps={{ min: 8, max: 24, 'aria-label': 'Font size' }}
    />
  );
}

// A text block has no accompanying text — its Content field already is the
// text, so the shell gets no text/onTextChange and renders no second editor.
export function TextBlockConfigForm({ config, onChange, testRunId, allSections }: TextBlockConfigFormProps) {
  const linkTargets = useMemo(() => buildLinkTargets(allSections), [allSections]);

  return (
    <SectionConfigShell
      sectionTitle="Text Block"
      sectionType="Text Block"
      previewType="text_block"
      previewConfig={config}
      testRunId={testRunId}
      allSections={allSections}
    >
      {/* A block's stored `markdown` decides how it is edited, so the preview here
          and the rendered report always agree. New blocks have no flag and default
          to markdown. A block carrying `markdown: false` was pinned there by the
          BackfillTextBlockMarkdownOff migration, which stamped every text block
          authored before markdown rendering existed precisely so its prose would
          NOT be reformatted — explicit ordered lists renumber, indentation
          collapses, nested bullets flatten. That flag is never written and never
          cleared from here: converting one silently rewrites a published report
          nobody edited, and the migration is documented as non-reversible because
          it cannot tell a backfilled false from a chosen one. */}
      <MarkdownField
        label="Content"
        value={config.content || ''}
        onChange={(content) => onChange({ ...config, content })}
        markdown={config.markdown ?? TEXT_BLOCK_MARKDOWN_DEFAULT}
        placeholder="Write your text here, or use the buttons above to format it"
        // ponytail: fixed rows, not autosize — the expand button covers anything longer.
        rows={12}
        linkTargets={linkTargets}
        toolbarExtra={
          // Flat, like the icon buttons beside them: the standard variant has no outline or underline.
          <Box sx={{ display: 'flex', gap: 0.5, alignItems: 'center', ml: 0.5 }}>
            <FontSizeField
              value={config.fontSize || 11}
              onCommit={(fontSize) => onChange({ ...config, fontSize })}
            />
            <Select
              variant="standard"
              disableUnderline
              value={config.alignment || 'left'}
              onChange={(e) => onChange({ ...config, alignment: e.target.value as TextBlockConfig['alignment'] })}
              sx={{ width: 84, ...TOOLBAR_FIELD_SX }}
              inputProps={{ 'aria-label': 'Alignment' }}
            >
              <MenuItem value="left">Left</MenuItem>
              <MenuItem value="center">Center</MenuItem>
              <MenuItem value="right">Right</MenuItem>
              <MenuItem value="justify">Justify</MenuItem>
            </Select>
          </Box>
        }
      />
    </SectionConfigShell>
  );
}

// ==================== SLO Section Config ====================

/** @public */
export interface SloConfig {
  maxItems?: number;
  showFailureDetails?: boolean;
}

interface SloConfigFormProps {
  config: SloConfig;
  onChange: (config: SloConfig) => void;
  text?: string;
  onTextChange: (text: string) => void;
  testRunId?: string;
  allSections?: ReportSectionConfig[];
}

export function SloConfigForm({ config, onChange, text, onTextChange, testRunId, allSections }: SloConfigFormProps) {
  return (
    <SectionConfigShell
      sectionTitle="Service Level Objectives"
      sectionType="SLO"
      previewType="slo"
      previewConfig={config}
      text={text}
      onTextChange={onTextChange}
      testRunId={testRunId}
      allSections={allSections}
    >
      <TextField
        label="Max Items"
        type="number"
        value={config.maxItems || 50}
        onChange={(e) => onChange({ ...config, maxItems: Number(e.target.value) })}
        size="small"
        inputProps={{ min: 1, max: 100 }}
      />
      <FormControlLabel
        control={
          <Switch
            checked={config.showFailureDetails ?? false}
            onChange={(e) => onChange({ ...config, showFailureDetails: e.target.checked })}
          />
        }
        label="Show details in case of failure"
      />
    </SectionConfigShell>
  );
}

// ==================== Apdex Section Config ====================

export interface ApdexConfig {
  showSummary?: boolean;
  errorThreshold?: number;
  warningThreshold?: number;
  showTransactionLevel?: boolean;
  includeDistributionChart?: boolean;
  excludeRampUp?: boolean;
}

interface ApdexConfigFormProps {
  config: ApdexConfig;
  onChange: (config: ApdexConfig) => void;
  text?: string;
  onTextChange: (text: string) => void;
  testRunId?: string; // Optional test run ID for preview
  allSections?: ReportSectionConfig[];
}

export function ApdexConfigForm({ config, onChange, text, onTextChange, testRunId, allSections }: ApdexConfigFormProps) {
  return (
    <SectionConfigShell
      sectionTitle="Apdex Score"
      sectionType="Apdex"
      previewType="apdex"
      previewConfig={config}
      text={text}
      onTextChange={onTextChange}
      testRunId={testRunId}
      allSections={allSections}
      previewContent={<ApdexSectionPreview testRunId={testRunId} config={config} text={text} />}
    >
      {/* Apply to analysis timerange only Toggle */}
      <Tooltip title="Apply statistics to the configured analysis timerange only" arrow>
        <FormControlLabel
          control={
            <Switch
              checked={config.excludeRampUp ?? true}
              onChange={(e) => onChange({ ...config, excludeRampUp: e.target.checked })}
              size="small"
              sx={{
                '& .MuiSwitch-switchBase.Mui-checked': {
                  color: 'primary.main',
                },
                '& .MuiSwitch-switchBase.Mui-checked + .MuiSwitch-track': {
                  backgroundColor: 'primary.main',
                },
              }}
            />
          }
          label="Apply to analysis timerange only"
          sx={{
            '& .MuiFormControlLabel-label': {
              fontSize: '0.875rem',
              fontWeight: 500,
            },
          }}
        />
      </Tooltip>
    </SectionConfigShell>
  );
}

// ==================== Transaction Response Times Config ====================

/** @public */
export interface TransactionResponseTimesConfig {
  /** Empty or absent = every scenario in the run. */
  scenarios?: string[];
  /** Older templates stored a single name here; "all" meant no filter. */
  scenario?: string;
  includeAggregated?: boolean;
  includeChildRequests?: boolean;
}

interface TransactionResponseTimesConfigFormProps {
  config: TransactionResponseTimesConfig;
  onChange: (config: TransactionResponseTimesConfig) => void;
  text?: string;
  onTextChange: (text: string) => void;
  testRunId?: string; // Optional test run ID for fetching scenarios and preview
  allSections?: ReportSectionConfig[];
}

export function TransactionResponseTimesConfigForm({ config, onChange, text, onTextChange, testRunId, allSections }: TransactionResponseTimesConfigFormProps) {
  const [scenarios, setScenarios] = useState<string[]>([]);
  const [loadingScenarios, setLoadingScenarios] = useState(false);

  // Fetch scenarios from transactions table
  useEffect(() => {
    if (!testRunId) {
      return;
    }

    const fetchScenarios = async () => {
      setLoadingScenarios(true);
      try {
        const response = await authenticatedFetch(
          `/test-runs/${testRunId}/transactions`,
          {
            method: 'GET',
            headers: {
              'Content-Type': 'application/json',
            },
          }
        );

        if (!response.ok) {
          const errorText = await response.text();
          console.error('Response error:', errorText);
          throw new Error(`Failed to fetch transactions: ${response.status} ${response.statusText}`);
        }

        const transactions = await response.json();

        if (!Array.isArray(transactions)) {
          console.error('Transactions is not an array:', typeof transactions, transactions);
          setScenarios([]);
          return;
        }

        if (transactions.length === 0) {
          console.warn('No transactions found for test run:', testRunId);
          setScenarios([]);
          return;
        }

        // Extract unique scenario names (not transaction names)
        const uniqueScenarios = Array.from(new Set(transactions.map((t: { scenario_name?: string }) => t.scenario_name).filter(Boolean)));
        setScenarios(uniqueScenarios as string[]);
      } catch (err) {
        console.error('Failed to fetch scenarios:', err);
        setScenarios([]);
      } finally {
        setLoadingScenarios(false);
      }
    };

    fetchScenarios();
  }, [testRunId]);

  // A legacy single-scenario config is shown as a one-item selection, so
  // opening an old template and saving it migrates it without losing the choice.
  const selectedScenarios = config.scenarios
    ?? (config.scenario && config.scenario !== 'all' ? [config.scenario] : []);

  const writeScenarios = (next: string[]) => {
    // Drop the superseded single-value key rather than leaving two sources of truth.
    const { scenario: _legacy, ...rest } = config;
    onChange({ ...rest, scenarios: next });
  };

  return (
    <SectionConfigShell
      sectionTitle={`Response Times - ${selectedScenarios.join(', ') || 'All scenarios'}`}
      sectionType="Transaction Response Times"
      previewType="transaction_response_times"
      previewConfig={config}
      text={text}
      onTextChange={onTextChange}
      testRunId={testRunId}
      allSections={allSections}
    >
      {/* Scenarios (multi-select; empty = all) — dropdown when the run's
          scenarios are known, free text otherwise */}
      <Typography variant="caption" color="text.secondary">Scenarios (empty = all)</Typography>
      {scenarios.length > 0 ? (
        <Select
          multiple
          value={selectedScenarios}
          onChange={(e) => {
            const value = e.target.value as string[];
            writeScenarios(typeof value === 'string' ? [value] : value);
          }}
          input={<OutlinedInput />}
          renderValue={(selected) => (selected as string[]).join(', ') || 'All scenarios'}
          fullWidth
          size="small"
          displayEmpty
          disabled={loadingScenarios}
        >
          {scenarios.map((scenario) => (
            <MenuItem key={scenario} value={scenario}>
              <Checkbox checked={selectedScenarios.includes(scenario)} />
              <ListItemText primary={scenario} />
            </MenuItem>
          ))}
        </Select>
      ) : (
        <TextField
          label="Scenario names (comma separated)"
          value={selectedScenarios.join(', ')}
          onChange={(e) =>
            writeScenarios(e.target.value.split(',').map((n) => n.trim()).filter(Boolean))
          }
          fullWidth
          size="small"
          placeholder="e.g., BrowseAndSearch, LoginFlow"
          disabled={loadingScenarios}
          helperText={
            loadingScenarios
              ? 'Loading scenarios...'
              : !testRunId
                ? 'No test run selected - enter scenario names manually, or leave empty for all'
                : 'No scenarios found for this test run - enter manually, or leave empty for all'
          }
        />
      )}

      <FormControlLabel
        control={
          <Switch
            checked={config.includeAggregated ?? false}
            onChange={(e) => onChange({ ...config, includeAggregated: e.target.checked })}
          />
        }
        label="Include 'All aggregated' series"
      />

      <FormControlLabel
        control={
          <Switch
            checked={config.includeChildRequests ?? false}
            onChange={(e) => onChange({ ...config, includeChildRequests: e.target.checked })}
          />
        }
        label="Include child requests"
      />

      {/* Debug info */}
      {process.env.NODE_ENV === 'development' && (
        <Typography variant="caption" color="text.secondary">
          Debug: testRunId={testRunId || 'undefined'}, scenarios={scenarios.length}, loading={loadingScenarios.toString()}
        </Typography>
      )}
    </SectionConfigShell>
  );
}

// ==================== Top 10 Lists Config ====================

const TOP10_LIST_OPTIONS: Array<{ key: NonNullable<Top10ListsConfig['lists']>[number]; label: string }> = [
  { key: 'slowest', label: 'Slowest Average Response Times' },
  { key: 'throughput', label: 'Highest Throughput' },
  { key: 'impact', label: 'Performance Impact Ranking' },
  { key: 'error_rate', label: 'Highest Error Rate' },
];

const ALL_TOP10_LIST_KEYS = TOP10_LIST_OPTIONS.map((o) => o.key);

export type Top10Scope = 'transactions' | 'requests' | 'urls';

/** Canonical order; the report renders scopes in this order however they were picked. */
export const TOP10_SCOPE_OPTIONS: { key: Top10Scope; label: string }[] = [
  { key: 'transactions', label: 'Transactions' },
  { key: 'requests', label: 'Requests' },
  { key: 'urls', label: 'URLs' },
];

/** @public */
export interface Top10ListsConfig {
  scopes?: Top10Scope[];
  /** @deprecated single-scope key from before a section could cover several. Read, never written. */
  scope?: Top10Scope;
  lists?: Array<'slowest' | 'throughput' | 'impact' | 'error_rate'>;
  scenarios?: string[];
  excludeRampUp?: boolean;
  includeUrl?: boolean;
}

interface Top10ListsConfigFormProps {
  config: Top10ListsConfig;
  onChange: (config: Top10ListsConfig) => void;
  text?: string;
  onTextChange: (text: string) => void;
  testRunId?: string;
  allSections?: ReportSectionConfig[];
}

export function Top10ListsConfigForm({ config, onChange, text, onTextChange, testRunId, allSections }: Top10ListsConfigFormProps) {
  const [scenarios, setScenarios] = useState<string[]>([]);

  useEffect(() => {
    if (!testRunId) return;
    const fetchScenarios = async () => {
      try {
        const response = await authenticatedFetch(`/test-runs/${testRunId}/transactions`, { method: 'GET' });
        if (!response.ok) return;
        const transactions = await response.json();
        if (!Array.isArray(transactions)) return;
        const unique = Array.from(
          new Set(transactions.map((t: { scenario_name?: string }) => t.scenario_name).filter(Boolean)),
        );
        setScenarios(unique as string[]);
      } catch {
        setScenarios([]);
      }
    };
    fetchScenarios();
  }, [testRunId]);

  // Mirrors the renderer's resolveScopes: `scopes` when present, else the legacy
  // single `scope`, else transactions. Sections saved before this was multi-scope
  // keep working, and the first edit writes the new shape.
  const selectedScopes: Top10Scope[] =
    config.scopes && config.scopes.length > 0
      ? config.scopes
      : config.scope
        ? [config.scope]
        : ['transactions'];
  const selectedLists = config.lists && config.lists.length > 0 ? config.lists : ALL_TOP10_LIST_KEYS;
  const selectedScenarios = config.scenarios ?? [];

  return (
    <SectionConfigShell
      sectionTitle="Top 10 Lists"
      sectionType="Top 10 Lists"
      previewType="top_10_lists"
      previewConfig={config}
      text={text}
      onTextChange={onTextChange}
      testRunId={testRunId}
      allSections={allSections}
    >
      {/* Scopes (multi-select) */}
      <Typography variant="caption" color="text.secondary">Scopes</Typography>
      <Select
        multiple
        value={selectedScopes}
        onChange={(e) => {
          const value = e.target.value as Top10Scope[];
          const picked = Array.isArray(value) ? value : [];
          // Never write an empty set: the renderer would fall back to transactions
          // and the form would then disagree with the report. Dropping the legacy
          // single-scope key leaves one shape behind after the first edit.
          const { scope: _legacy, ...rest } = config;
          onChange({
            ...rest,
            scopes:
              picked.length > 0
                ? TOP10_SCOPE_OPTIONS.filter((o) => picked.includes(o.key)).map((o) => o.key)
                : ['transactions'],
          });
        }}
        input={<OutlinedInput />}
        renderValue={(selected) =>
          TOP10_SCOPE_OPTIONS.filter((o) => (selected as Top10Scope[]).includes(o.key))
            .map((o) => o.label)
            .join(', ')
        }
        fullWidth
        size="small"
      >
        {TOP10_SCOPE_OPTIONS.map((o) => (
          <MenuItem key={o.key} value={o.key}>
            <Checkbox checked={selectedScopes.includes(o.key)} />
            <ListItemText primary={o.label} />
          </MenuItem>
        ))}
      </Select>

      {/* Lists (multi-select) */}
      <Typography variant="caption" color="text.secondary">Lists to include</Typography>
      <Select
        multiple
        value={selectedLists}
        onChange={(e) => {
          const value = e.target.value as Top10ListsConfig['lists'];
          onChange({ ...config, lists: Array.isArray(value) ? value : [] });
        }}
        input={<OutlinedInput />}
        renderValue={(selected) =>
          TOP10_LIST_OPTIONS.filter((o) => (selected as string[]).includes(o.key)).map((o) => o.label).join(', ')
        }
        fullWidth
        size="small"
      >
        {TOP10_LIST_OPTIONS.map((o) => (
          <MenuItem key={o.key} value={o.key}>
            <Checkbox checked={selectedLists.includes(o.key)} />
            <ListItemText primary={o.label} />
          </MenuItem>
        ))}
      </Select>

      {/* Scenarios (multi-select; empty = all) */}
      {scenarios.length > 0 && (
        <>
          <Typography variant="caption" color="text.secondary">Scenarios (empty = all)</Typography>
          <Select
            multiple
            value={selectedScenarios}
            onChange={(e) => {
              const value = e.target.value as string[];
              onChange({ ...config, scenarios: typeof value === 'string' ? [value] : value });
            }}
            input={<OutlinedInput />}
            renderValue={(selected) => (selected as string[]).join(', ') || 'All scenarios'}
            fullWidth
            size="small"
          >
            {scenarios.map((s) => (
              <MenuItem key={s} value={s}>
                <Checkbox checked={selectedScenarios.includes(s)} />
                <ListItemText primary={s} />
              </MenuItem>
            ))}
          </Select>
        </>
      )}

      {/* includeUrl — applies to the requests scope only, mirrors the
          Compare/Perf-Analysis URL toggle. Shown whenever requests is among the
          selected scopes; the renderer ignores it for the others. */}
      {selectedScopes.includes('requests') && (
        <FormControlLabel
          control={
            <Switch
              checked={config.includeUrl ?? false}
              onChange={(e) => onChange({ ...config, includeUrl: e.target.checked })}
            />
          }
          label="Show URL"
        />
      )}
    </SectionConfigShell>
  );
}

// ==================== Error Analysis Config ====================

/** @public */
export interface ErrorAnalysisConfig {
  /** Empty or absent = every scenario in the run. */
  scenarios?: string[];
  /** Restrict to the analysis window (after ramp-up, before ramp-down). */
  excludeRampUp?: boolean;
  includeChart?: boolean;
  /** Rows in the per-request table before it is capped. */
  topN?: number;
}

interface ErrorAnalysisConfigFormProps {
  config: ErrorAnalysisConfig;
  onChange: (config: ErrorAnalysisConfig) => void;
  text?: string;
  onTextChange: (text: string) => void;
  testRunId?: string;
  allSections?: ReportSectionConfig[];
}

export function ErrorAnalysisConfigForm({ config, onChange, text, onTextChange, testRunId, allSections }: ErrorAnalysisConfigFormProps) {
  const [scenarios, setScenarios] = useState<string[]>([]);

  useEffect(() => {
    if (!testRunId) return;
    let cancelled = false;
    const fetchScenarios = async () => {
      try {
        const response = await authenticatedFetch(`/test-runs/${testRunId}/transactions`, { method: 'GET' });
        if (!response.ok) return;
        const transactions = await response.json();
        if (!Array.isArray(transactions) || cancelled) return;
        setScenarios(Array.from(
          new Set(transactions.map((t: { scenario_name?: string }) => t.scenario_name).filter(Boolean)),
        ) as string[]);
      } catch {
        if (!cancelled) setScenarios([]);
      }
    };
    fetchScenarios();
    return () => { cancelled = true; };
  }, [testRunId]);

  const selectedScenarios = config.scenarios ?? [];

  return (
    <SectionConfigShell
      sectionTitle="Error Analysis"
      sectionType="Error Analysis"
      previewType="error_analysis"
      previewConfig={config}
      text={text}
      onTextChange={onTextChange}
      testRunId={testRunId}
      allSections={allSections}
    >
      {scenarios.length > 0 && (
        <>
          <Typography variant="caption" color="text.secondary">Scenarios (empty = all)</Typography>
          <Select
            multiple
            value={selectedScenarios}
            onChange={(e) => {
              const value = e.target.value as string[];
              onChange({ ...config, scenarios: typeof value === 'string' ? [value] : value });
            }}
            input={<OutlinedInput />}
            renderValue={(selected) => (selected as string[]).join(', ') || 'All scenarios'}
            fullWidth
            size="small"
            displayEmpty
          >
            {scenarios.map((s) => (
              <MenuItem key={s} value={s}>
                <Checkbox checked={selectedScenarios.includes(s)} />
                <ListItemText primary={s} />
              </MenuItem>
            ))}
          </Select>
        </>
      )}

      <FormControlLabel
        control={
          <Switch
            checked={config.includeChart ?? true}
            onChange={(e) => onChange({ ...config, includeChart: e.target.checked })}
          />
        }
        label="Include errors-over-time chart"
      />

      <FormControlLabel
        control={
          <Switch
            checked={config.excludeRampUp ?? true}
            onChange={(e) => onChange({ ...config, excludeRampUp: e.target.checked })}
          />
        }
        label="Analysis timerange only (exclude ramp-up / ramp-down)"
      />

      <TextField
        label="Max failing requests listed"
        type="number"
        value={config.topN ?? 20}
        onChange={(e) => onChange({ ...config, topN: Number(e.target.value) })}
        size="small"
        inputProps={{ min: 1, max: 200 }}
        helperText="The rest are summarised as 'and N more'."
      />

      <Typography variant="caption" color="text.secondary">
        Counts and rates only. Response bodies, headers and cookies are never included — reports can be
        downloaded and shared by link.
      </Typography>
    </SectionConfigShell>
  );
}

// ==================== Dynatrace Hosts Config ====================

export const DYNATRACE_HOST_COLUMN_OPTIONS: { key: DynatraceHostColumn; label: string; hint?: string }[] = [
  { key: 'cpu', label: 'CPU', hint: 'average usage + core count' },
  { key: 'memory', label: 'Memory', hint: 'average usage + total memory' },
  { key: 'diskLatency', label: 'Disk latency', hint: 'average read + write time' },
  { key: 'diskIops', label: 'Disk IOPS', hint: 'read + write operations per second' },
  // Kept for templates that already selected it. utilTime saturates at 100% on any
  // device that services requests in parallel, so it cannot say how far past capacity
  // a disk is — see DYNATRACE_HOST_COLUMNS.
  { key: 'disk', label: 'Disk utilization', hint: 'busy time; prefer latency or IOPS' },
  { key: 'network', label: 'Network traffic' },
  { key: 'problems', label: 'Problems' },
];

/** @public */
export interface DynatraceHostsConfig {
  /** Empty or absent = every host mapped to the run's workload. */
  hostIds?: string[];
  columns?: DynatraceHostColumn[];
  /** One table per label instead of one flat table. */
  groupByLabel?: boolean;
}

interface DistributedTracingConfig {
  tracingInstanceId?: string;
  serviceName?: string;
  scenario?: string;
  transaction?: string;
  sampler?: string;
  baselineTestRunId?: string;
}

interface DistributedTracingConfigFormProps {
  config: DistributedTracingConfig;
  onChange: (config: DistributedTracingConfig) => void;
  text?: string;
  onTextChange: (text: string) => void;
  testRunId?: string;
  systemUnderTestId?: string;
  testEnvironment?: string;
  workload?: string;
  allSections?: ReportSectionConfig[];
}

export function DistributedTracingConfigForm({ config, onChange, text, onTextChange, testRunId, systemUnderTestId, testEnvironment, workload, allSections }: DistributedTracingConfigFormProps) {
  const [services, setServices] = useState<TracingService[]>([]);
  // Same source as the tracing card's request filter: `scenario|transaction|request` names.
  const [requestNames, setRequestNames] = useState<string[]>([]);
  const baselineCandidates = useBaselineCandidates(systemUnderTestId, testRunId, true);

  useEffect(() => {
    if (!systemUnderTestId) return;
    let cancelled = false;
    fetchTracingServices(systemUnderTestId, testEnvironment, workload)
      .then((rows) => { if (!cancelled) setServices(rows); })
      .catch(() => { if (!cancelled) setServices([]); });
    return () => { cancelled = true; };
  }, [systemUnderTestId, testEnvironment, workload]);

  useEffect(() => {
    if (!testRunId) return;
    let cancelled = false;
    authenticatedFetch(`/test-runs/${testRunId}/request-names`, { method: 'GET' })
      .then((r) => (r.ok ? r.json() : []))
      .then((names) => { if (!cancelled && Array.isArray(names)) setRequestNames(names); })
      .catch(() => { if (!cancelled) setRequestNames([]); });
    return () => { cancelled = true; };
  }, [testRunId]);

  // One entry per tracing instance; a service's names come from the instance the config points at.
  const instances = useMemo(() => {
    const byId = new Map<string, TracingService['tracingInstance']>();
    services.forEach((s) => byId.set(s.tracingInstanceId, s.tracingInstance));
    return Array.from(byId.entries());
  }, [services]);
  const serviceNames = services.find((s) => s.tracingInstanceId === config.tracingInstanceId)?.serviceNames ?? [];
  // Each level narrows the one above it, exactly as the card's RequestFilteringSection does.
  const parts = useMemo(() => requestNames.map((name) => name.split('|')), [requestNames]);
  const distinct = (values: Array<string | undefined>) =>
    Array.from(new Set(values.filter((v): v is string => !!v))).sort();
  const scenarios = useMemo(() => distinct(parts.map((p) => p[0])), [parts]);
  const transactionNames = useMemo(
    () => distinct(parts.filter((p) => !config.scenario || p[0] === config.scenario).map((p) => p[1])),
    [parts, config.scenario],
  );
  const samplerNames = useMemo(
    () => distinct(parts.filter((p) => p[0] === config.scenario && p[1] === config.transaction).map((p) => p[2])),
    [parts, config.scenario, config.transaction],
  );

  return (
    <SectionConfigShell
      sectionTitle="Distributed Tracing"
      sectionType="Distributed Tracing"
      previewType="distributed_tracing"
      previewConfig={config}
      text={text}
      onTextChange={onTextChange}
      testRunId={testRunId}
      allSections={allSections}
      previewDisabled={!config.tracingInstanceId || !config.serviceName || !config.scenario || !config.transaction}
      previewDisabledReason="Select a tracing service, scenario and transaction to enable preview"
    >
      <FormControl size="small" fullWidth>
        <InputLabel id="tracing-instance-label">Tracing instance</InputLabel>
        <Select
          labelId="tracing-instance-label"
          label="Tracing instance"
          value={config.tracingInstanceId ?? ''}
          onChange={(e) => onChange({ ...config, tracingInstanceId: e.target.value || undefined, serviceName: undefined })}
        >
          {instances.map(([id, instance]) => (
            <MenuItem key={id} value={id}>{instance.label}</MenuItem>
          ))}
        </Select>
      </FormControl>

      <FormControl size="small" fullWidth disabled={!config.tracingInstanceId}>
        <InputLabel id="tracing-service-label">Service</InputLabel>
        <Select
          labelId="tracing-service-label"
          label="Service"
          value={config.serviceName ?? ''}
          onChange={(e) => onChange({ ...config, serviceName: e.target.value || undefined })}
        >
          {serviceNames.map((name) => (
            <MenuItem key={name} value={name}>{name}</MenuItem>
          ))}
        </Select>
      </FormControl>

      <FormControl size="small" fullWidth>
        <InputLabel id="tracing-scenario-label">Scenario</InputLabel>
        <Select
          labelId="tracing-scenario-label"
          label="Scenario"
          value={config.scenario ?? ''}
          onChange={(e) => onChange({ ...config, scenario: e.target.value || undefined, transaction: undefined, sampler: undefined })}
        >
          {scenarios.map((name) => (
            <MenuItem key={name} value={name}>{name}</MenuItem>
          ))}
        </Select>
      </FormControl>

      <Autocomplete
        size="small"
        options={transactionNames}
        value={config.transaction ?? null}
        onChange={(_e, value) => onChange({ ...config, transaction: value ?? undefined, sampler: undefined })}
        renderInput={(params) => <TextField {...params} label="Transaction" />}
      />

      {/* Optional: without a request the summary covers every request of the transaction. */}
      <Autocomplete
        size="small"
        options={samplerNames}
        value={config.sampler ?? null}
        disabled={!config.transaction}
        onChange={(_e, value) => onChange({ ...config, sampler: value ?? undefined })}
        renderInput={(params) => (
          <TextField {...params} label="Request (optional)" helperText="Leave empty for every request of the transaction." />
        )}
      />

      <BaselineRunSelect
        candidates={baselineCandidates}
        value={config.baselineTestRunId}
        withoutSynthetic
        onChange={(c) => onChange({ ...config, baselineTestRunId: c?.test_run_id })}
      />
    </SectionConfigShell>
  );
}

interface DynatraceHostsConfigFormProps {
  config: DynatraceHostsConfig;
  onChange: (config: DynatraceHostsConfig) => void;
  text?: string;
  onTextChange: (text: string) => void;
  testRunId?: string;
  systemUnderTestId?: string;
  testEnvironment?: string;
  workload?: string;
  allSections?: ReportSectionConfig[];
}

interface HostOption {
  entityId: string;
  entityDisplayName: string;
  labels: string[];
}

export function DynatraceHostsConfigForm({ config, onChange, text, onTextChange, testRunId, systemUnderTestId, testEnvironment, workload, allSections }: DynatraceHostsConfigFormProps) {
  const [hosts, setHosts] = useState<HostOption[]>([]);
  const [labelFilter, setLabelFilter] = useState<string[]>([]);

  useEffect(() => {
    if (!systemUnderTestId) return;
    let cancelled = false;
    const params = new URLSearchParams({ systemId: systemUnderTestId });
    if (testEnvironment) params.set('environment', testEnvironment);
    if (workload) params.set('workload', workload);
    authenticatedFetch(`/dynatrace/entities/mappings?${params}`, { method: 'GET' })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: Array<{ entityType: string; entityId: string; entityDisplayName: string; labels?: string[] }>) => {
        if (cancelled || !Array.isArray(rows)) return;
        setHosts(
          rows
            .filter((m) => m.entityType === 'HOST')
            .map((m) => ({ entityId: m.entityId, entityDisplayName: m.entityDisplayName, labels: m.labels ?? [] }))
            .sort((a, b) => a.entityDisplayName.localeCompare(b.entityDisplayName)),
        );
      })
      .catch(() => { if (!cancelled) setHosts([]); });
    return () => { cancelled = true; };
  }, [systemUnderTestId, testEnvironment, workload]);

  const labelOptions = useMemo(() => Array.from(new Set(hosts.flatMap((h) => h.labels))).sort(), [hosts]);
  // AND across the chosen labels, like the Hosts tab filter.
  const filteredHosts = useMemo(
    () => (labelFilter.length === 0 ? hosts : hosts.filter((h) => labelFilter.every((l) => h.labels.includes(l)))),
    [hosts, labelFilter],
  );
  const selectedIds = config.hostIds ?? [];
  // A saved id whose mapping is gone still needs an option, or Autocomplete drops it silently.
  const selected = selectedIds.map((id) => hosts.find((h) => h.entityId === id) ?? { entityId: id, entityDisplayName: id, labels: [] });
  const columns = config.columns?.length ? config.columns : DEFAULT_DYNATRACE_HOST_COLUMNS;

  const toggleColumn = (key: DynatraceHostColumn) => {
    const next = columns.includes(key) ? columns.filter((c) => c !== key) : [...columns, key];
    onChange({ ...config, columns: next });
  };

  return (
    <SectionConfigShell
      sectionTitle="Dynatrace Hosts"
      sectionType="Dynatrace Hosts"
      previewType="dynatrace_hosts"
      previewConfig={config}
      text={text}
      onTextChange={onTextChange}
      testRunId={testRunId}
      allSections={allSections}
    >
      {labelOptions.length > 0 && (
        <Autocomplete
          multiple
          size="small"
          options={labelOptions}
          value={labelFilter}
          onChange={(_e, value) => setLabelFilter(value)}
          renderInput={(params) => <TextField {...params} label="Filter hosts by label" helperText="Narrows the host list below; it is not saved." />}
        />
      )}
      <Autocomplete
        multiple
        size="small"
        options={filteredHosts}
        value={selected}
        isOptionEqualToValue={(a, b) => a.entityId === b.entityId}
        getOptionLabel={(h) => h.entityDisplayName}
        onChange={(_e, value) => onChange({ ...config, hostIds: value.map((h) => h.entityId) })}
        renderOption={(props, h) => (
          <li {...props} key={h.entityId}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
              <span>{h.entityDisplayName}</span>
              {h.labels.map((l) => <Chip key={l} label={l} size="small" variant="outlined" color="info" />)}
            </Box>
          </li>
        )}
        renderInput={(params) => (
          <TextField
            {...params}
            label="Hosts"
            placeholder={selected.length ? '' : 'All hosts'}
            helperText={hosts.length === 0 ? 'No Dynatrace hosts are mapped to this system' : 'Empty = every mapped host'}
          />
        )}
      />
      {labelFilter.length > 0 && filteredHosts.length > 0 && (
        <Button
          size="small"
          sx={{ alignSelf: 'flex-start' }}
          onClick={() => onChange({ ...config, hostIds: Array.from(new Set([...selectedIds, ...filteredHosts.map((h) => h.entityId)])) })}
        >
          Add all {filteredHosts.length} hosts matching the label filter
        </Button>
      )}

      <FormControlLabel
        control={<Switch checked={config.groupByLabel ?? false} onChange={(e) => onChange({ ...config, groupByLabel: e.target.checked })} />}
        label="Group hosts by label"
      />

      <Typography variant="caption" color="text.secondary">Columns</Typography>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
        {DYNATRACE_HOST_COLUMN_OPTIONS.map((c) => (
          <FormControlLabel
            key={c.key}
            control={<Checkbox size="small" checked={columns.includes(c.key)} onChange={() => toggleColumn(c.key)} />}
            label={c.hint ? `${c.label} (${c.hint})` : c.label}
          />
        ))}
      </Box>
    </SectionConfigShell>
  );
}

// ==================== Regressions Config ====================

/** @public */
export interface RegressionsConfig {
  maxItems?: number;
  showImprovements?: boolean;
}

interface RegressionsConfigFormProps {
  config: RegressionsConfig;
  onChange: (config: RegressionsConfig) => void;
  text?: string;
  onTextChange: (text: string) => void;
  testRunId?: string;
  allSections?: ReportSectionConfig[];
}

export function RegressionsConfigForm({ config, onChange, text, onTextChange, testRunId, allSections }: RegressionsConfigFormProps) {
  return (
    <SectionConfigShell
      sectionTitle="Anomaly Detection"
      sectionType="Anomaly Detection"
      previewType="regressions"
      previewConfig={config}
      text={text}
      onTextChange={onTextChange}
      testRunId={testRunId}
      allSections={allSections}
    >
      <TextField
        label="Max Items"
        type="number"
        value={config.maxItems ?? 50}
        onChange={(e) => onChange({ ...config, maxItems: Number(e.target.value) })}
        size="small"
        inputProps={{ min: 1, max: 100 }}
      />
      <FormControlLabel
        control={
          <Switch
            checked={config.showImprovements ?? false}
            onChange={(e) => onChange({ ...config, showImprovements: e.target.checked })}
          />
        }
        label="Show Improvements"
      />
    </SectionConfigShell>
  );
}

// ==================== Graphs Config ====================

/** @public */
export interface GraphsConfig {
  /** Graph presets saved from the Graphs card; the section draws only what it selects. */
  graphPresetIds?: string[];
  /** Trends presets saved from the Trends card, drawn as one value-per-run chart each. */
  trendsPresetIds?: string[];
  /**
   * Compare presets saved from the Compare card, each drawn as a chart of the current run's
   * series over the same series in the run the preset was saved against.
   */
  comparePresetIds?: string[];
  panels?: string[];
  showLegends?: boolean;
  /**
   * Draw only the analysis time range (plus a thin margin), with each Y axis
   * scaled to the data inside it. Off = the whole run with the excluded bands
   * dimmed, which is what the Graphs card shows.
   */
  analysisRangeOnly?: boolean;
  /** Draw the run's events on each time-series chart, like the Graphs card. Unset = on. */
  showEvents?: boolean;
  /**
   * No longer offered by the form. Kept on the type so a template saved before
   * the toggle was removed still type-checks and keeps rendering as it did.
   */
  includeAggregated?: boolean;
}

interface GraphsConfigFormProps {
  config: GraphsConfig;
  onChange: (config: GraphsConfig) => void;
  text?: string;
  onTextChange: (text: string) => void;
  testRunId?: string;
  allSections?: ReportSectionConfig[];
}

export function GraphsConfigForm({ config, onChange, text, onTextChange, testRunId, allSections }: GraphsConfigFormProps) {
  const [presets, setPresets] = useState<GraphPreset[]>([]);
  const [trendsPresets, setTrendsPresets] = useState<TrendsPreset[]>([]);
  const [comparePresets, setComparePresets] = useState<ComparePreset[]>([]);
  const [loadingPresets, setLoadingPresets] = useState(false);

  // The same lists the Graphs, Trends and Compare cards show for this run: their own presets
  // plus the global ones.
  useEffect(() => {
    let cancelled = false;
    const fetchPresets = async () => {
      setLoadingPresets(true);
      try {
        const [graphs, trends, compares] = await Promise.all([
          GraphPresetsAPI.getAll(testRunId).catch(() => [] as GraphPreset[]),
          TrendsPresetsAPI.getAll(testRunId ?? '').catch(() => [] as TrendsPreset[]),
          ComparePresetsAPI.getAll(testRunId).catch(() => [] as ComparePreset[]),
        ]);
        if (!cancelled) {
          setPresets(graphs);
          setTrendsPresets(trends);
          setComparePresets(compares);
        }
      } finally {
        if (!cancelled) setLoadingPresets(false);
      }
    };
    fetchPresets();
    return () => { cancelled = true; };
  }, [testRunId]);

  const selectedPresetIds = config.graphPresetIds ?? [];
  const selectedTrendsPresetIds = config.trendsPresetIds ?? [];
  const selectedComparePresetIds = config.comparePresetIds ?? [];
  const nameOf = (id: string) => presets.find((p) => p.id === id)?.name ?? id;
  const trendsNameOf = (id: string) => trendsPresets.find((p) => p.id === id)?.name ?? id;
  const compareNameOf = (id: string) => comparePresets.find((p) => p.id === id)?.name ?? id;

  return (
    <SectionConfigShell
      sectionTitle="Custom Graphs"
      sectionType="Graphs"
      previewType="graphs"
      previewConfig={config}
      text={text}
      onTextChange={onTextChange}
      testRunId={testRunId}
      allSections={allSections}
    >
      {/* Graph presets — the section's series selection. Nothing is discovered: a section
          with no presets, trends or compare selected draws no charts. */}
      <Typography variant="caption" color="text.secondary">
        Graph presets (one chart each)
      </Typography>
      <Select
        multiple
        value={selectedPresetIds}
        onChange={(e) => {
          const value = e.target.value as string[];
          onChange({ ...config, graphPresetIds: typeof value === 'string' ? [value] : value });
        }}
        input={<OutlinedInput />}
        renderValue={(selected) =>
          (selected as string[]).map(nameOf).join(', ') || 'No graph charts'
        }
        fullWidth
        size="small"
        displayEmpty
        disabled={loadingPresets || presets.length === 0}
      >
        {presets.map((preset) => (
          <MenuItem key={preset.id} value={preset.id}>
            <Checkbox checked={selectedPresetIds.includes(preset.id)} />
            <ListItemText
              primary={preset.name}
              secondary={`${preset.seriesConfig?.length ?? 0} series${preset.isGlobal ? ' · global' : ''}`}
            />
          </MenuItem>
        ))}
      </Select>
      {presets.length === 0 && !loadingPresets && (
        <Typography variant="caption" color="text.secondary">
          No graph presets found. Save one from the Graphs card on a test run first.
        </Typography>
      )}

      {/* Trends presets — each becomes a chart of the series' statistic per run, over
          the same run window as the Trend Charts section. */}
      <Typography variant="caption" color="text.secondary">
        Trends presets (one value-per-run chart each)
      </Typography>
      <Select
        multiple
        value={selectedTrendsPresetIds}
        onChange={(e) => {
          const value = e.target.value as string[];
          onChange({ ...config, trendsPresetIds: typeof value === 'string' ? [value] : value });
        }}
        input={<OutlinedInput />}
        renderValue={(selected) =>
          (selected as string[]).map(trendsNameOf).join(', ') || 'No trend charts'
        }
        fullWidth
        size="small"
        displayEmpty
        disabled={loadingPresets || trendsPresets.length === 0}
      >
        {trendsPresets.map((preset) => (
          <MenuItem key={preset.id} value={preset.id}>
            <Checkbox checked={selectedTrendsPresetIds.includes(preset.id)} />
            <ListItemText
              primary={preset.name}
              secondary={`${preset.series_config?.length ?? 0} series · ${preset.evaluate_type ?? 'avg'}${preset.is_global ? ' · global' : ''}`}
            />
          </MenuItem>
        ))}
      </Select>
      {trendsPresets.length === 0 && !loadingPresets && (
        <Typography variant="caption" color="text.secondary">
          No trends presets found. Save one from the Trends card on a test run first.
        </Typography>
      )}

      {/* Compare presets — one current-vs-baseline chart each, over the run each was saved against. */}
      <Typography variant="caption" color="text.secondary">
        Compare presets (one current-vs-baseline chart each)
      </Typography>
      <Select
        multiple
        value={selectedComparePresetIds}
        onChange={(e) => {
          const value = e.target.value as string[];
          onChange({ ...config, comparePresetIds: typeof value === 'string' ? [value] : value });
        }}
        input={<OutlinedInput />}
        renderValue={(selected) =>
          (selected as string[]).map(compareNameOf).join(', ') || 'No compare charts'
        }
        fullWidth
        size="small"
        displayEmpty
        disabled={loadingPresets || comparePresets.length === 0}
      >
        {comparePresets.map((preset) => (
          <MenuItem key={preset.id} value={preset.id}>
            <Checkbox checked={selectedComparePresetIds.includes(preset.id)} />
            <ListItemText
              primary={preset.name}
              secondary={`${preset.series_config?.length ?? 0} series · ${preset.baseline_test_run_id ? `vs ${presetBaselineLabel(preset.baseline_test_run_id)}` : 'no baseline'}${preset.is_global ? ' · global' : ''}`}
            />
          </MenuItem>
        ))}
      </Select>
      {comparePresets.length === 0 && !loadingPresets && (
        <Typography variant="caption" color="text.secondary">
          No compare presets found. Save one from the Compare card on a test run first.
        </Typography>
      )}

      <FormControlLabel
        control={
          <Switch
            checked={config.showLegends ?? true}
            onChange={(e) => onChange({ ...config, showLegends: e.target.checked })}
          />
        }
        label="Show Legends"
      />
      <FormControlLabel
        control={
          <Switch
            checked={config.analysisRangeOnly ?? false}
            onChange={(e) => onChange({ ...config, analysisRangeOnly: e.target.checked })}
          />
        }
        label="Show analysis time range only"
      />
      <FormControlLabel
        control={
          <Switch
            checked={config.showEvents ?? true}
            onChange={(e) => onChange({ ...config, showEvents: e.target.checked })}
            slotProps={{ input: { 'aria-label': 'Show events' } }}
          />
        }
        label="Show events"
      />
      {/* No offsets here: the chart shades the run's own analysis time range,
          the way the Graphs card does. */}
      <Typography variant="caption" color="text.secondary">
        {config.analysisRangeOnly
          ? 'Charts cover the analysis time range only, with a small margin so the offset lines stay visible. Each Y axis is scaled to the data inside the range.'
          : 'Charts cover the whole run; the analysis time range is marked on each chart.'}
      </Typography>
    </SectionConfigShell>
  );
}

// ==================== AWR Config ====================

/** @public */
export interface AwrConfig {
  topSqlCount?: number;
  showSqlStats?: boolean;
  showWaitEvents?: boolean;
  showTablespaceUsage?: boolean;
  includeExecutionPlans?: boolean;
}

interface AwrConfigFormProps {
  config: AwrConfig;
  onChange: (config: AwrConfig) => void;
  text?: string;
  onTextChange: (text: string) => void;
  testRunId?: string;
  allSections?: ReportSectionConfig[];
}

export function AwrConfigForm({ config, onChange, text, onTextChange, testRunId, allSections }: AwrConfigFormProps) {
  return (
    <SectionConfigShell
      sectionTitle="AWR Analysis"
      sectionType="AWR"
      previewType="awr"
      previewConfig={config}
      text={text}
      onTextChange={onTextChange}
      testRunId={testRunId}
      allSections={allSections}
    >
      <TextField
        label="Top SQL Count"
        type="number"
        value={config.topSqlCount || 10}
        onChange={(e) => onChange({ ...config, topSqlCount: Number(e.target.value) })}
        size="small"
        inputProps={{ min: 1, max: 50 }}
      />
      <FormControlLabel
        control={
          <Switch
            checked={config.showSqlStats ?? true}
            onChange={(e) => onChange({ ...config, showSqlStats: e.target.checked })}
          />
        }
        label="Show SQL Stats"
      />
      <FormControlLabel
        control={
          <Switch
            checked={config.showWaitEvents ?? true}
            onChange={(e) => onChange({ ...config, showWaitEvents: e.target.checked })}
          />
        }
        label="Show Wait Events"
      />
      <FormControlLabel
        control={
          <Switch
            checked={config.showTablespaceUsage ?? false}
            onChange={(e) => onChange({ ...config, showTablespaceUsage: e.target.checked })}
          />
        }
        label="Show Tablespace Usage"
      />
      <FormControlLabel
        control={
          <Switch
            checked={config.includeExecutionPlans ?? false}
            onChange={(e) => onChange({ ...config, includeExecutionPlans: e.target.checked })}
          />
        }
        label="Include Execution Plans"
      />
    </SectionConfigShell>
  );
}

// ==================== Trends Config ====================

/** @public */
/** Sentinel meaning "start at ADAPT's most recent change point" (CHANGE_POINT_WINDOW in the API). */
export const TRENDS_CHANGE_POINT = 'changepoint';

export interface TrendsConfig {
  /** Oldest run to include: a test run id, or TRENDS_CHANGE_POINT. */
  oldestTestRunId?: string;
  /** @deprecated run-count window from before the oldest-run picker; still honoured as a cap */
  timeRange?: {
    runCount?: number;
  };
  source?: 'performance-metrics' | 'grafana' | 'dynatrace';
  // Which metric data the per-dashboard trend tables cover. Empty at a level means
  // everything under the level above it.
  dashboardLabels?: string[];
  panels?: { id: number; title: string; dashboardLabel?: string }[];
  series?: { dashboardLabel: string; panelId: number; metricName: string }[];
}

interface TrendsConfigFormProps {
  config: TrendsConfig;
  onChange: (config: TrendsConfig) => void;
  text?: string;
  onTextChange: (text: string) => void;
  testRunId?: string;
  allSections?: ReportSectionConfig[];
  systemUnderTestId?: string;
  testEnvironment?: string;
  workload?: string;
}

export function TrendsConfigForm({
  config, onChange, text, onTextChange, testRunId, systemUnderTestId, testEnvironment, workload, allSections,
}: TrendsConfigFormProps) {
  const source = config.source ?? 'performance-metrics';
  const dashboards = useSourceDashboards(source, systemUnderTestId, testEnvironment, workload);
  const runCandidates = useBaselineCandidates(systemUnderTestId, testRunId);
  const oldest = config.oldestTestRunId ?? TRENDS_CHANGE_POINT;

  return (
    <SectionConfigShell
      sectionTitle="Trend Charts"
      sectionType="Trends"
      previewType="trends"
      previewConfig={config}
      text={text}
      onTextChange={onTextChange}
      testRunId={testRunId}
      allSections={allSections}
    >
      {/* Where the window starts. The default follows ADAPT: everything since the run at
          which it last saw the system change, because older runs describe a system that has
          since moved. Pin a run to override it. */}
      <FormControl size="small" fullWidth>
        <InputLabel id="trends-oldest-label">Oldest test run</InputLabel>
        <Select
          labelId="trends-oldest-label"
          label="Oldest test run"
          value={oldest}
          onChange={(e) => onChange({ ...config, oldestTestRunId: e.target.value })}
        >
          <MenuItem value={TRENDS_CHANGE_POINT}>Most recent change point</MenuItem>
          {runCandidates.map((c) => (
            <MenuItem key={c.test_run_id} value={c.test_run_id}>
              {c.test_run_id}
              {c.application_release ? ` · ${c.application_release}` : ''}
            </MenuItem>
          ))}
        </Select>
      </FormControl>

      {/* The aggregated run-level trend always leads the section; these pick what is
          tabled underneath it, one table per dashboard. */}
      <FormControl size="small" fullWidth>
        <InputLabel id="trends-source-label">Source</InputLabel>
        <Select
          labelId="trends-source-label"
          label="Source"
          value={source}
          onChange={(e) => onChange({
            ...config,
            source: e.target.value as TrendsConfig['source'],
            dashboardLabels: undefined,
            panels: undefined,
            series: undefined,
          })}
        >
          <MenuItem value="performance-metrics">Performance Metrics</MenuItem>
          <MenuItem value="grafana">Grafana</MenuItem>
          <MenuItem value="dynatrace">Dynatrace</MenuItem>
        </Select>
      </FormControl>

      <MetricSelectionCascade
        source={source}
        dashboards={dashboards}
        systemUnderTestId={systemUnderTestId}
        testEnvironment={testEnvironment}
        workload={workload}
        testRunId={testRunId}
        includeUrlPanels
        value={config}
        onChange={(v) => onChange({ ...config, ...v })}
      />
    </SectionConfigShell>
  );
}

// ==================== Comparisons Config ====================

/** @public */
export interface ComparisonsConfig {
  baselineTestRunId?: string;
  source?: 'performance-metrics' | 'grafana' | 'dynatrace';
  metrics?: ('avg' | 'p90' | 'p95' | 'p99')[];
  thresholds?: { good: number; warning: number; minAbsolute?: number };
  // grafana/dynatrace only: scope the comparison to dashboards, their panels and their
  // series. Each level left empty means "everything below the level above it".
  dashboardLabels?: string[];
  panels?: { id: number; title: string; dashboardLabel?: string }[];
  series?: { dashboardLabel: string; panelId: number; metricName: string }[];
  /** @deprecated single-dashboard key from before multi-select; read on load, never written */
  dashboardLabel?: string;
  // grafana/dynatrace only: pair current-run dashboards with differently named
  // dashboards from the baseline run's environment
  dashboardMap?: { current: string; baseline: string }[];
  /**
   * Draw a current-vs-baseline graph under the table for the rows that moved, each in a
   * collapsed disclosure. Off by default: it is one inline SVG per row in a document that
   * is stored, shared and printed.
   */
  showRowGraphs?: boolean;
  /** Draw the current run's events on the row graphs. Unset = on. */
  showEvents?: boolean;
}

interface ComparisonsConfigFormProps {
  config: ComparisonsConfig;
  onChange: (config: ComparisonsConfig) => void;
  text?: string;
  onTextChange: (text: string) => void;
  testRunId?: string;
  allSections?: ReportSectionConfig[];
  systemUnderTestId?: string;
  testEnvironment?: string;
  workload?: string;
}

export function ComparisonsConfigForm({ config, onChange, text, onTextChange, testRunId, systemUnderTestId, testEnvironment, workload, allSections }: ComparisonsConfigFormProps) {
  const source = config.source ?? 'performance-metrics';
  const baselineCandidates = useBaselineCandidates(systemUnderTestId, testRunId, true);
  // The baseline run may live in a different environment/workload — its
  // dashboard list (for the mapping dropdowns) is fetched for THAT scope.
  const baselineCandidate = baselineCandidates.find((c) => c.test_run_id === config.baselineTestRunId);
  const sourceDashboards = useSourceDashboards(source, systemUnderTestId, testEnvironment, workload);
  const baselineDashboards = useSourceDashboards(
    source, systemUnderTestId, baselineCandidate?.test_environment, baselineCandidate?.workload,
  );

  // Keep in step with the renderer's default (comparisons-renderer.ts).
  const metrics = config.metrics ?? ['avg', 'p90', 'p95'];
  // The control group shares this run's system and environment and pairs by dashboard id, so
  // there is no differently named baseline dashboard to map: the renderer ignores a mapping.
  const againstControlGroup = config.baselineTestRunId === CONTROL_GROUP_BASELINE;

  const toggleMetric = (metric: 'avg' | 'p90' | 'p95' | 'p99') => {
    const next = metrics.includes(metric) ? metrics.filter((m) => m !== metric) : [...metrics, metric];
    onChange({ ...config, metrics: next });
  };

  return (
    <SectionConfigShell
      sectionTitle="Test Comparisons"
      sectionType="Comparisons"
      previewType="comparisons"
      previewConfig={config}
      text={text}
      onTextChange={onTextChange}
      testRunId={testRunId}
      allSections={allSections}
      // Without a baseline the preview can only render the "no baseline configured" empty
      // state, so the button offers nothing but a round trip. An empty candidate list is NOT
      // that case: the picker still offers the "previous run" / "previous SLO-passing run" /
      // "control group" sentinels, which the renderer resolves per report, so a selected
      // sentinel is a perfectly good baseline even when this SUT has no other runs to pin.
      previewDisabled={!config.baselineTestRunId}
      previewDisabledReason={
        baselineCandidates.length === 0
          ? 'No earlier run to pin — select a baseline that is resolved per report to enable preview'
          : 'Select a baseline run to enable preview'
      }
    >
      {/* Baseline run selector — shared compare-card-style Autocomplete */}
      <BaselineRunSelect
        candidates={baselineCandidates}
        value={config.baselineTestRunId}
        onChange={(c) => onChange({ ...config, baselineTestRunId: c?.test_run_id })}
      />

      {/* Source selector */}
      <FormControl size="small" fullWidth>
        <InputLabel id="source-label">Source</InputLabel>
        <Select
          labelId="source-label"
          label="Source"
          value={config.source ?? 'performance-metrics'}
          onChange={(e) =>
            // Switching source invalidates any dashboard/panel selection from the previous source
            onChange({
              ...config,
              source: e.target.value as ComparisonsConfig['source'],
              dashboardLabels: undefined,
              dashboardLabel: undefined,
              panels: undefined,
              series: undefined,
              dashboardMap: undefined,
            })
          }
        >
          <MenuItem value="performance-metrics">Performance Metrics</MenuItem>
          <MenuItem value="grafana">Grafana</MenuItem>
          <MenuItem value="dynatrace">Dynatrace</MenuItem>
        </Select>
      </FormControl>

      {/* Dashboards → panels → series cascade (grafana/dynatrace only) */}
      <MetricSelectionCascade
        source={source}
        dashboards={sourceDashboards}
        systemUnderTestId={systemUnderTestId}
        testEnvironment={testEnvironment}
        workload={workload}
        testRunId={testRunId}
        includeUrlPanels
        value={config}
        onChange={(v) => onChange({ ...config, ...v })}
      />

      {/* Metric checkboxes */}
      <Box>
        <Typography variant="caption" color="text.secondary">Metrics</Typography>
        <Box sx={{ display: 'flex', gap: 1 }}>
          {(['avg', 'p90', 'p95', 'p99'] as const).map((m) => (
            <FormControlLabel
              key={m}
              control={
                <Checkbox
                  checked={metrics.includes(m)}
                  onChange={() => toggleMetric(m)}
                  size="small"
                />
              }
              label={m}
            />
          ))}
        </Box>
      </Box>

      {/* Threshold number fields */}
      <TextField
        label="Good threshold (%)"
        type="number"
        size="small"
        value={config.thresholds?.good ?? 10}
        onChange={(e) =>
          onChange({
            ...config,
            thresholds: { good: Number(e.target.value), warning: config.thresholds?.warning ?? 50 },
          })
        }
        inputProps={{ min: 0, max: 100 }}
      />
      <TextField
        label="Warning threshold (%)"
        type="number"
        size="small"
        value={config.thresholds?.warning ?? 50}
        onChange={(e) =>
          onChange({
            ...config,
            thresholds: { good: config.thresholds?.good ?? 10, warning: Number(e.target.value), minAbsolute: config.thresholds?.minAbsolute },
          })
        }
        inputProps={{ min: 0, max: 100 }}
      />
      <TextField
        label="Min. absolute change"
        type="number"
        size="small"
        value={config.thresholds?.minAbsolute ?? ''}
        onChange={(e) => {
          const v = e.target.value === '' ? undefined : Number(e.target.value);
          onChange({
            ...config,
            thresholds: { good: config.thresholds?.good ?? 10, warning: config.thresholds?.warning ?? 50, minAbsolute: v },
          });
        }}
        helperText="Changes smaller than this (in the metric's units, e.g. ms) are treated as no difference. Leave empty to disable."
        inputProps={{ min: 0 }}
      />

      {/* Sits under the thresholds because they decide WHICH rows get a graph: the ones
          outside the good band. */}
      <FormControlLabel
        control={
          <Switch
            checked={config.showRowGraphs ?? false}
            onChange={(e) => onChange({ ...config, showRowGraphs: e.target.checked })}
          />
        }
        label="Show a graph per changed row"
      />
      {config.showRowGraphs && (
        <FormControlLabel
          control={
            <Switch
              checked={config.showEvents ?? true}
              onChange={(e) => onChange({ ...config, showEvents: e.target.checked })}
              slotProps={{ input: { 'aria-label': 'Show events on the row graphs' } }}
            />
          }
          label="Show events on the row graphs"
        />
      )}
      <Typography variant="caption" color="text.secondary" sx={{ mt: -1 }}>
        {config.showRowGraphs
          ? againstControlGroup
            ? 'Current vs the control-group mean (a flat line; needs the avg metric) in an expandable row under each changed row — the ones outside the good band, worst first, at most 20. Collapsed by default; a PDF prints them all open.'
            : 'Current vs baseline in an expandable row under each changed row — the ones outside the good band, worst first, at most 20. Collapsed by default; a PDF prints them all open.'
          : 'Off: the section is the comparison table only.'}
      </Typography>

      {/* Dashboard-map editor (grafana + dynatrace): pair a current-run dashboard
          with a differently named dashboard from the baseline run's environment */}
      {source !== 'performance-metrics' && againstControlGroup && (config.dashboardMap?.length ?? 0) > 0 && (
        <Typography variant="caption" color="text.secondary">
          The dashboard mapping is not used with the control group: its runs share this run&apos;s environment and dashboards.
        </Typography>
      )}
      {source !== 'performance-metrics' && !againstControlGroup && (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          <Typography variant="caption" color="text.secondary">
            Dashboard mapping (current → baseline) — map when the baseline run&apos;s dashboards have different names (e.g. per-environment dashboards)
          </Typography>
          {(config.dashboardMap ?? []).map((row, i) => (
            <Box key={i} sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
              <Autocomplete
                options={sourceDashboards.map((d) => d.label)}
                value={row.current || null}
                onChange={(_, v) => { const dm = [...(config.dashboardMap ?? [])]; dm[i] = { ...dm[i]!, current: v ?? '' }; onChange({ ...config, dashboardMap: dm }); }}
                size="small"
                sx={{ flex: 1 }}
                renderInput={(params) => <TextField {...params} label="Current dashboard" />}
              />
              <Autocomplete
                options={baselineDashboards.map((d) => d.label)}
                value={row.baseline || null}
                onChange={(_, v) => { const dm = [...(config.dashboardMap ?? [])]; dm[i] = { ...dm[i]!, baseline: v ?? '' }; onChange({ ...config, dashboardMap: dm }); }}
                size="small"
                sx={{ flex: 1 }}
                renderInput={(params) => (
                  <TextField
                    {...params}
                    label="Baseline dashboard"
                    helperText={!config.baselineTestRunId ? 'Select a baseline run first' : undefined}
                  />
                )}
              />
              <IconButton size="small" onClick={() => { const dm = [...(config.dashboardMap ?? [])]; dm.splice(i, 1); onChange({ ...config, dashboardMap: dm }); }}><DeleteIcon fontSize="small" /></IconButton>
            </Box>
          ))}
          <Button size="small" onClick={() => onChange({ ...config, dashboardMap: [...(config.dashboardMap ?? []), { current: '', baseline: '' }] })}>Add dashboard mapping</Button>
        </Box>
      )}
    </SectionConfigShell>
  );
}

// ==================== Comments Config ====================

/** @public */
export interface CommentsConfig {
  /** Card keys whose threads to include; empty or absent = every card. `by-card` layout only. */
  cards?: string[];
  /** `by-card` (absent) lists threads per card; `stories` walks the run's published analysis stories. */
  layout?: CommentsSectionLayout;
}

interface CommentsConfigFormProps {
  config: CommentsConfig;
  onChange: (config: CommentsConfig) => void;
  text?: string;
  onTextChange: (text: string) => void;
  testRunId?: string;
  allSections?: ReportSectionConfig[];
}

export function CommentsConfigForm({ config, onChange, text, onTextChange, testRunId, allSections }: CommentsConfigFormProps) {
  const known = new Set<string>(COMMENT_CARD_KEYS);
  const selected = (Array.isArray(config.cards) ? config.cards : []).filter((c): c is CommentCardKey => known.has(c));
  const layout = commentsSectionLayout(config as Record<string, unknown>);
  return (
    <SectionConfigShell
      sectionTitle="Comments"
      sectionType="Comments"
      previewType="comments"
      previewConfig={config}
      text={text}
      onTextChange={onTextChange}
      testRunId={testRunId}
      allSections={allSections}
    >
      <FormControl fullWidth size="small">
        <InputLabel id="comments-layout-label">Layout</InputLabel>
        <Select
          labelId="comments-layout-label"
          label="Layout"
          value={layout}
          onChange={(e) => onChange({ ...config, layout: e.target.value as CommentsSectionLayout })}
        >
          <MenuItem value="by-card">By card</MenuItem>
          <MenuItem value="stories">Investigations</MenuItem>
        </Select>
        <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5 }}>
          {layout === 'stories'
            ? 'Every published investigation of the run, step by step. Comments in no investigation are left out.'
            : 'Every comment thread not already shown in its own section, grouped by the card it was written on. A preview lists them all.'}
        </Typography>
      </FormControl>
      {layout === 'by-card' && <Autocomplete
        multiple
        size="small"
        options={[...COMMENT_CARD_KEYS]}
        value={selected}
        getOptionLabel={(key) => COMMENT_CARD_LABELS[key] ?? key}
        onChange={(_e, value) => onChange({ ...config, cards: value })}
        renderInput={(params) => (
          <TextField
            {...params}
            label="Cards"
            placeholder={selected.length ? '' : 'All cards'}
            helperText="Empty = threads from every card. Graphs markers are drawn on their chart."
          />
        )}
      />}
    </SectionConfigShell>
  );
}

// ==================== Loki / Elasticsearch Logs Config ====================

/** @public Every field optional: an empty config is the recommended default. */
export interface LokiLogsConfig {
  includeApplications?: boolean;
  includePatterns?: boolean;
  onlyNewPatterns?: boolean;
  patternLevels?: 'error' | 'warn' | 'all';
  includeSamples?: boolean;
  includePanels?: boolean;
  maxRows?: number;
  /** Values of the connection's application label; empty = every application. */
  services?: string[];
}

/** @public Same settings as the Loki section: the Elasticsearch card reports the same findings. */
export type ElasticsearchLogsConfig = LokiLogsConfig;

interface LokiLogsConfigFormProps {
  config: LokiLogsConfig;
  onChange: (config: LokiLogsConfig) => void;
  text?: string;
  onTextChange: (text: string) => void;
  testRunId?: string;
  allSections?: ReportSectionConfig[];
}

type RunServices = (testRunId: string) => Promise<{ configured: boolean; services?: Array<{ service: string }> }>;

interface LogsSource {
  title: string;
  previewType: 'loki_logs' | 'elasticsearch_logs';
  panelsLabel: string;
  fetchSummary: RunServices;
}

const LOKI_SOURCE: LogsSource = { title: 'Loki Logs', previewType: 'loki_logs', panelsLabel: 'Loki panel totals', fetchSummary: fetchLokiRunSummary as RunServices };
const ELASTICSEARCH_SOURCE: LogsSource = {
  title: 'Elasticsearch Logs', previewType: 'elasticsearch_logs', panelsLabel: 'Elasticsearch panel totals', fetchSummary: fetchEsRunSummary as RunServices,
};

export function LokiLogsConfigForm(props: LokiLogsConfigFormProps) {
  return <LogsConfigForm {...props} source={LOKI_SOURCE} />;
}

export function ElasticsearchLogsConfigForm(props: LokiLogsConfigFormProps) {
  return <LogsConfigForm {...props} source={ELASTICSEARCH_SOURCE} />;
}

function LogsConfigForm({ config, onChange, text, onTextChange, testRunId, allSections, source }: LokiLogsConfigFormProps & { source: LogsSource }) {
  // Application names come from this run's snapshot; a saved one the run lacks stays selectable.
  const [services, setServices] = useState<string[]>([]);
  const { fetchSummary } = source;
  useEffect(() => {
    if (!testRunId) return;
    let cancelled = false;
    fetchSummary(testRunId)
      .then((s) => { if (!cancelled && s.configured) setServices((s.services ?? []).map((x) => x.service)); })
      .catch(() => { if (!cancelled) setServices([]); });
    return () => { cancelled = true; };
  }, [testRunId, fetchSummary]);

  const set = (patch: Partial<LokiLogsConfig>) => onChange({ ...config, ...patch });
  const toggle = (key: keyof LokiLogsConfig, label: string, fallback: boolean, helper?: string) => (
    <FormControlLabel
      control={<Switch checked={(config[key] as boolean | undefined) ?? fallback} onChange={(e) => set({ [key]: e.target.checked })} />}
      label={helper ? <Box><Typography variant="body2">{label}</Typography><Typography variant="caption" color="text.secondary">{helper}</Typography></Box> : label}
    />
  );
  const selected = config.services ?? [];
  const options = Array.from(new Set([...services, ...selected]));

  return (
    <SectionConfigShell
      sectionTitle={source.title}
      sectionType={source.title}
      previewType={source.previewType}
      previewConfig={config}
      text={text}
      onTextChange={onTextChange}
      testRunId={testRunId}
      allSections={allSections}
    >
      <Typography variant="caption" color="text.secondary">
        Always shows the error rate against the baseline (the run&apos;s control group, else its previous runs), log and error line counts and the number of new patterns.
      </Typography>
      {toggle('includeApplications', 'Applications', true, 'Error rate per application against the baseline, worst first')}
      {toggle('includePatterns', 'Top log patterns', true, 'Most frequent patterns, NEW when no baseline run had them')}
      {(config.includePatterns ?? true) && toggle('onlyNewPatterns', 'Only new patterns', false, 'Leave out patterns the baseline runs already had')}
      {toggle('includeSamples', 'Latest error lines', false, 'Raw log lines; may contain identifiers, check before sharing')}
      {toggle('includePanels', source.panelsLabel, false)}
      <FormControl size="small">
        <InputLabel id={`${source.previewType}-levels`}>Levels</InputLabel>
        <Select
          labelId={`${source.previewType}-levels`}
          label="Levels"
          value={config.patternLevels ?? 'warn'}
          onChange={(e) => set({ patternLevels: e.target.value as LokiLogsConfig['patternLevels'] })}
        >
          <MenuItem value="error">Errors</MenuItem>
          <MenuItem value="warn">Errors and warnings</MenuItem>
          <MenuItem value="all">All levels</MenuItem>
        </Select>
      </FormControl>
      <TextField
        size="small"
        type="number"
        label="Rows per table"
        // Empty stays empty (the default, 10, applies) so a value can be cleared and retyped.
        value={config.maxRows ?? ''}
        placeholder="10"
        inputProps={{ min: 1, max: 50 }}
        onChange={(e) => {
          const n = Number(e.target.value);
          set({ maxRows: e.target.value === '' || !Number.isFinite(n) ? undefined : Math.min(50, Math.max(1, Math.floor(n))) });
        }}
      />
      <Autocomplete
        multiple
        freeSolo
        size="small"
        options={options}
        value={selected}
        onChange={(_e, value) => set({ services: value.map(String).filter(Boolean) })}
        renderInput={(params) => (
          <TextField
            {...params}
            label="Applications"
            placeholder={selected.length ? '' : 'All applications'}
            helperText="Empty = the whole run. Narrows every figure and table to these applications."
          />
        )}
      />
    </SectionConfigShell>
  );
}
