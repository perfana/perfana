'use client';

/**
 * Generate Report Dialog - Redesigned
 *
 * Modern UI for building custom reports with template support
 */

import { useState, useEffect, useMemo, useRef, useCallback, Fragment } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  Box,
  Typography,
  Alert,
  CircularProgress,
  Switch,
  FormControlLabel,
  IconButton,
  Chip,
  TextField,
  MenuItem,
  useMediaQuery,
  Tooltip,
} from '@mui/material';
import { includesComments, sectionTakesComments } from '@perfana/shared/constants/comment-cards';
import { REPORT_LANGUAGES, REPORT_LANGUAGE_LABELS, type ReportLanguage } from '@perfana/shared/types';
import { ReportLanguageContext } from './preview/report-language-context';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type Active,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragMoveEvent,
  type DragStartEvent,
  DragOverlay,
  type Over,
  pointerWithin,
  type UniqueIdentifier,
  useDroppable,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ClearDragWhenIdle } from '@/components/dnd/ClearDragWhenIdle';
import {
  Assignment as AssignmentIcon,
  Description as DescriptionIcon,
  DragIndicator as DragIcon,
  Delete as DeleteIcon,
  Settings as SettingsIcon,
  Star as StarIcon,
  WarningAmber as WarningAmberIcon,
} from '@mui/icons-material';
import {
  generateAdHocReport,
  getTemplateSummaries,
  getTemplate,
  updateTemplate,
  type TemplateSummary,
  type TemplateDetail,
  type ReportSectionConfig,
  type ReportSectionType,
  type ReportStyling,
  getSectionText,
} from '@/lib/api/reports';
import { MAX_REPORT_SECTIONS, SECTION_RENDER_TITLES } from '@perfana/shared/types';
import { SECTION_CONFIG, sortByOrder } from './section-config';
import { AddSectionMenu } from './AddSectionMenu';
import { ReportVariablesProvider } from './ReportVariablesProvider';
import { SectionTitleProvider } from './SectionTitleContext';
import {
  HeaderConfigForm,
  IndexConfigForm,
  TextBlockConfigForm,
  SloConfigForm,
  ApdexConfigForm,
  TransactionResponseTimesConfigForm,
  RegressionsConfigForm,
  GraphsConfigForm,
  AwrConfigForm,
  TrendsConfigForm,
  ComparisonsConfigForm,
  DynatraceHostsConfigForm,
  CommentsConfigForm,
  LokiLogsConfigForm,
  ElasticsearchLogsConfigForm,
  DistributedTracingConfigForm,
  Top10ListsConfigForm,
  ErrorAnalysisConfigForm,
  findSectionAnchorWarnings,
} from './SectionConfigs';
import { BaselineRunSelect, useBaselineCandidates, type BaselineCandidate } from './BaselineRunSelect';
import { sectionSummary } from './section-summary';
import { sectionsFingerprint } from './template-changes';
import { SaveTemplateChangesDialog, type TemplateChangesExit } from './SaveTemplateChangesDialog';
import { useHistoryBackGuard } from './useHistoryBackGuard';

// ==================== Types ====================

/** @public */
export interface ReportScope {
  systemId: string;
  testEnvironment: string;
  workload: string;
}

/** @public */
export interface GenerateReportDialogProps {
  open: boolean;
  onClose: () => void;
  /** Closes the builder and reopens the report viewer it was opened from (see `ReportToEdit.returnToViewer`). */
  onBackToViewer?: () => void;
  testRunId?: string; // Optional for template builder mode
  scope: ReportScope;
  onSuccess?: (reportId: string, jobId: string) => void;
  onError?: (error: string) => void;
  // Template builder mode
  mode?: 'report' | 'template-builder';
  initialSections?: ReportSectionConfig[];
  initialStyling?: ReportStyling;
  onTemplateBuilt?: (sections: ReportSectionConfig[], styling?: ReportStyling) => void;
  /** Report mode: open the builder on a generated report's configuration instead of the starting point. */
  reportToEdit?: ReportToEdit | null;
}

/**
 * A generated report's configuration, reopened for editing. Generating from it adds a version to
 * that report's lineage rather than a new report.
 */
export interface ReportToEdit {
  /** The report being edited; the generated result becomes its next version. */
  reportId?: string;
  reportName?: string;
  /** Opened from the report viewer: the header offers to go back there instead of to the template. */
  returnToViewer?: boolean;
  sections: ReportSectionConfig[];
  /** Position, in the order `sections` sorts to, of the section to open first (the viewer's edit icon). */
  focusSectionIndex?: number;
  language?: ReportLanguage | null;
  /**
   * The template the report came from, loaded so that "save changes to template" is offered when the
   * builder's sections differ from it. Null once that template was deleted.
   */
  template?: TemplateDetail | null;
}

// ==================== Section Configuration ====================


const MAX_SECTIONS = MAX_REPORT_SECTIONS;

/** Below this many sections the count is noise, so the label stays hidden. */
const SECTION_COUNT_VISIBLE_FROM = MAX_SECTIONS - 5;

// The droppable after the last row: dropping a section here appends it to the report.
const LIST_END_ID = 'report-list-end';

// A section dragged in from the Add section menu lands where the pointer is, not where it is nearest:
// outside the list there is no position to insert at, so nothing should match there.
const paletteCollisionDetection: CollisionDetection = (args) =>
  args.active.data.current?.paletteType ? pointerWithin(args) : closestCenter(args);

/**
 * Layouts offered on the empty canvas. A blank page is the hardest place to start, and these are
 * the two shapes almost every report takes; anything can be added or removed afterwards.
 */
const STARTER_LAYOUTS: ReadonlyArray<{ name: string; description: string; sections: ReportSectionType[] }> = [
  {
    name: 'Executive summary',
    description: 'Did it pass, and what stands out',
    sections: ['header', 'slo', 'apdex', 'regressions'],
  },
  {
    name: 'Full analysis',
    description: 'The complete picture, section by section',
    sections: ['header', 'slo', 'apdex', 'transaction_response_times', 'error_analysis', 'top_10_lists', 'regressions', 'trends'],
  },
];

/** A starting-point card. A real button: these are the only way past that screen, and a div has no keyboard path. */
const STARTING_POINT_SX = {
  display: 'block',
  flexShrink: 0,
  width: '100%',
  p: 3,
  borderRadius: 2,
  bgcolor: 'transparent',
  color: 'inherit',
  font: 'inherit',
  textAlign: 'left',
  cursor: 'pointer',
  transition: 'border-color 0.2s, background-color 0.2s',
  '&:hover': { borderColor: 'primary.main', bgcolor: 'action.hover' },
  '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 },
} as const;

// ==================== Drag and drop ====================

// ClearDragWhenIdle (components/dnd) ends the dialog's drag state when dnd-kit ended the drag
// without calling onDragEnd or onDragCancel. Nothing else clears this state, and while it is set
// the dialog ignores the mouse and Escape, so the report in progress could not be reached again.

// ==================== Main Component ====================

export function GenerateReportDialog({
  open,
  onClose,
  onBackToViewer,
testRunId,
  scope,
  onSuccess,
  onError,
  mode = 'report',
  initialSections = [],
  initialStyling,
  onTemplateBuilt,
  reportToEdit = null,
}: GenerateReportDialogProps) {
  const isTemplateBuilder = mode === 'template-builder';

  // Template state
  const [templates, setTemplates] = useState<TemplateSummary[]>([]);
  const [selectedTemplate, setSelectedTemplate] = useState<TemplateDetail | null>(null);
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [showTemplateSelector, setShowTemplateSelector] = useState(!isTemplateBuilder);
  // Changes on top of the template the report started from. The fingerprint of the template's
  // sections is taken when it loads (and again when the changes are saved into it), so editing a
  // section and then putting it back reads as unchanged. Only a report built from a template has
  // one: a report from scratch has nothing to save the changes to.
  const [templateFingerprint, setTemplateFingerprint] = useState<string | null>(null);
  // The sections a generated report was opened with. Back to viewer regenerates it only when they changed.
  const [reportBaseline, setReportBaseline] = useState<string | null>(null);
  // Set while the "save changes to the template?" prompt is up, to what the user was doing.
  const [pendingExit, setPendingExit] = useState<TemplateChangesExit | null>(null);
  const [savingTemplateChanges, setSavingTemplateChanges] = useState(false);
  const [templateSaveError, setTemplateSaveError] = useState<string | null>(null);
  // '' = the organization's default report language, resolved by the API at generation time.
  // Reset on every open below, so one report's pick never silently carries over to the next.
  const [reportLanguage, setReportLanguage] = useState<ReportLanguage | ''>('');
  // Report builder state
  // Sorted by `order`, which is what the report renders by: a stored template's array order can
  // disagree with it, and the first add or move renumbers `order` from the array position.
  const [sections, setSections] = useState<ReportSectionConfig[]>(() => sortByOrder(initialSections));
  // One stable key per card, kept in step with `sections` by every edit that inserts, removes or
  // moves one. Index keys handed a card's expanded state and form state to whichever section
  // landed at its position, which a drop into the middle of the list does on every add.
  const keyCounter = useRef(0);
  const freshKeys = (n: number) => Array.from({ length: n }, () => `section-${keyCounter.current++}`);
  const [sectionKeys, setSectionKeys] = useState<string[]>(() => freshKeys(initialSections.length));
  // The one section whose configuration is open beside the list. Its key, not its index, so it
  // follows the section when the list is reordered.
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const selectedIndex = selectedKey === null ? -1 : sectionKeys.indexOf(selectedKey);

  // Reset while rendering, not in an effect: this dialog stays mounted while closed on the test-run
  // page, and one commit with the old value mounts the last report's whole builder, with every
  // card's form firing its fetches, only for the starting point to replace it.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open && !isTemplateBuilder) setShowTemplateSelector(!reportToEdit);
    if (open) {
      setPendingExit(null);
      setTemplateSaveError(null);
      setReportLanguage(reportToEdit?.language ?? '');
      setReportBaseline(reportToEdit && !isTemplateBuilder ? sectionsFingerprint(sortByOrder(reportToEdit.sections)) : null);
      setSelectedKey(null);
      // Opening on a generated report: its configuration is where the builder starts. Whatever template
      // an earlier session loaded is not this report's, so the changes check must not compare against it.
      if (reportToEdit && !isTemplateBuilder) {
        // The linked template is what the changes check compares against: the builder opens on the
        // report's own configuration, so a difference from the template is offered for saving at exit.
        const template = reportToEdit.template ?? null;
        setSelectedTemplate(template);
        setTemplateFingerprint(template ? sectionsFingerprint(sortByOrder(template.sections ?? [])) : null);
        setSections(sortByOrder(reportToEdit.sections));
        const keys = freshKeys(reportToEdit.sections.length);
        setSectionKeys(keys);
        const focus = reportToEdit.focusSectionIndex;
        if (focus !== undefined && focus >= 0 && focus < keys.length) setSelectedKey(keys[focus] ?? null);
      }
    }
  }
  // A drag of a section to a new place in the list. While one is in hand Escape must reach dnd-kit's
  // cancel: the Dialog would otherwise swallow it and close, taking the unsaved report with it.
  const [dragging, setDragging] = useState(false);
  // A section being dragged in from the Add section menu, and the position it would land at.
  // The ref is what the drop reads: the state is for the marker, and it may not have committed yet.
  const [paletteDrag, setPaletteDrag] = useState<ReportSectionType | null>(null);
  const [paletteSlot, setPaletteSlot] = useState<number | null>(null);
  const paletteSlotRef = useRef<number | null>(null);
  // A keyboard drag leaves the mouse locked out with nothing on screen saying why, so the list
  // spells out the keys, and there is no grabbing cursor: the mouse is not holding anything.
  const [keyboardDrag, setKeyboardDrag] = useState(false);
  // Narrow windows stack the list above the configuration instead of beside it.
  const isNarrowDialog = useMediaQuery('(max-width:900px)');
  const [saveAsTemplate, setSaveAsTemplate] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Report generation state (polling handled by parent component)
  const [generationStatus, setGenerationStatus] = useState<string>('');

  const currentFingerprint = useMemo(() => sectionsFingerprint(sections), [sections]);
  // Keyed by section object identity: every entry of `sections` is the object the list and the
  // configuration pane were handed.
  const anchorWarnings = useMemo(() => findSectionAnchorWarnings(sections), [sections]);
  const hasTemplateChanges =
    open &&
    !isTemplateBuilder &&
    !showTemplateSelector &&
    selectedTemplate !== null &&
    templateFingerprint !== null &&
    currentFingerprint !== templateFingerprint;
  // Sections changed since the report was opened: leaving for the viewer generates them as a new version.
  const hasReportChanges =
    open && !isTemplateBuilder && reportBaseline !== null && currentFingerprint !== reportBaseline;

  // Template-level baseline: sections that compare against a baseline test run
  // can all be pointed at one run from a single dropdown.
  // Every comparisons section is a baseline-run comparison — the old control-group mode is gone.
  const isBaselineSection = (s: ReportSectionConfig) => s.type === 'comparisons';
  const baselineSections = sections.filter(isBaselineSection);
  const baselineSectionCount = baselineSections.length;
  const baselineIds = new Set(
    baselineSections
      .map((s) => (s.config as Record<string, unknown> | undefined)?.baselineTestRunId)
      .filter((v): v is string => typeof v === 'string' && v.length > 0),
  );
  // The one baseline in use, if there is exactly one; a new section starts on it.
  const sharedBaselineId = baselineIds.size === 1 ? [...baselineIds][0] : undefined;
  // Unset baselines are filtered out of the set above, so "one in use" does not mean every section
  // is on it. The shared picker shows a value only when they all are: offered one pinned and one
  // unset section it read "Applied to all" with Generate blocked, and re-picking that value fires
  // no change, so it could not repair what it was showing.
  const allOnSharedBaseline = sharedBaselineId !== undefined && baselineSections.every((s) =>
    (s.config as Record<string, unknown> | undefined)?.baselineTestRunId === sharedBaselineId);
  // Nobody has picked one yet (size 0) is not an override; anything else short of all-on-one is.
  const baselinesDiffer = baselineIds.size > 0 && !allOnSharedBaseline;
  const baselineCandidates = useBaselineCandidates(
    scope.systemId,
    testRunId,
    open && !isTemplateBuilder && baselineSectionCount > 0,
  );
  // A comparisons section with no baseline renders one empty state and nothing else, so
  // generating the report is a wasted round trip. Templates are configured without a test
  // run in hand, so they are exempt — a template may legitimately be saved unpinned.
  //
  // The block is "no baseline SELECTED", never "no candidate to pin". The picker always
  // offers the resolved-per-report sentinels, so a run with no earlier run of its own can
  // still be given a perfectly good baseline; an empty candidate list is also what a failed
  // fetch produces. Gating on the list disabled Generate on both. Same rule as the section's
  // own preview button — see previewDisabled in SectionConfigs.tsx.
  const baselineBlockReason = isTemplateBuilder || baselineSectionCount === 0
    ? null
    : baselineSections.some((s) => !(s.config as Record<string, unknown> | undefined)?.baselineTestRunId)
      ? 'Select a baseline run for every comparison section before generating the report.'
      : null;

  // "Save as template" name conflict: template summaries are scoped to the
  // same (system, environment, workload) as the DB unique constraint, so a
  // client-side match means the server would reject it.
  const templateNameTaken = saveAsTemplate &&
    templates.some((t) => t.name.trim() === templateName.trim() && templateName.trim() !== '');

  const handleSharedBaselineChange = (candidate: BaselineCandidate | null) => {
    setSections(sections.map((s) =>
      isBaselineSection(s)
        ? { ...s, config: { ...(s.config ?? {}), baselineTestRunId: candidate?.test_run_id } }
        : s,
    ));
  };

  // Which template load may still write. See handleLoadTemplate.
  const templateLoad = useRef(0);

  // Load templates on open (skip in template-builder mode)
  useEffect(() => {
    // A template still loading when the dialog closes or its scope changes is no longer wanted.
    templateLoad.current++;
    if (!open || isTemplateBuilder) return;

    // A different scope's report starts over, without waiting for its templates. Not when it opens
    // on a generated report, which starts in the builder.
    if (!reportToEdit) setShowTemplateSelector(true);
    let cancelled = false;

    const fetchTemplates = async () => {
      setTemplatesLoading(true);
      setError(null);

      try {
        const summaries = await getTemplateSummaries(
          scope.systemId,
          scope.testEnvironment,
          scope.workload
        );

        if (!cancelled) setTemplates(summaries);
      } catch (err) {
        console.error('[GenerateReportDialog] Failed to fetch templates:', err);
        if (!cancelled) setError(err && typeof err === 'object' && 'message' in err ? (err as Error).message : 'Failed to load templates');
      } finally {
        if (!cancelled) setTemplatesLoading(false);
      }
    };

    fetchTemplates();
    return () => {
      cancelled = true;
    };
    // The scope's strings, not the object: the test-run page passes a fresh literal on every
    // render, so a websocket update or a toast re-ran this and threw the user out of the builder.
  }, [open, scope.systemId, scope.testEnvironment, scope.workload, isTemplateBuilder, reportToEdit]);

  // Note: Report generation polling is now handled by parent component (page.tsx)
  // This dialog just initiates the generation and returns the report ID immediately

  // Handle section reorder
  const handleReorder = (fromIndex: number, toIndex: number) => {
    setSections(arrayMove(sections, fromIndex, toIndex).map((section, order) => ({ ...section, order })));
    setSectionKeys(arrayMove(sectionKeys, fromIndex, toIndex));
  };

  // Handle drag and drop
  const sensors = useSensors(
    // A few pixels of travel before a drag starts, so a click on a section still selects it.
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const handleDragStart = ({ active, activatorEvent }: DragStartEvent) => {
    setDragging(true);
    setKeyboardDrag(activatorEvent instanceof KeyboardEvent);
    setPaletteDrag(active.data?.current?.paletteType ?? null);
  };

  const clearDrag = () => {
    setDragging(false);
    setKeyboardDrag(false);
    setPaletteDrag(null);
    setPaletteSlot(null);
    paletteSlotRef.current = null;
  };

  /**
   * Where a section dragged from the Add section menu would be inserted: before or after the row
   * under the pointer, by which half of that row the dragged preview's centre is in. Dropped on the
   * end of the list, it appends. Anywhere else there is no position, so null.
   */
  const paletteSlotFor = (active: Active, over: Over | null): number | null => {
    if (!over || sections.length >= MAX_SECTIONS) return null;
    if (over.id === LIST_END_ID) return sections.length;
    const index = sectionKeys.indexOf(String(over.id));
    if (index < 0) return null;
    const translated = active.rect.current.translated;
    if (!translated) return index;
    const previewCentre = translated.top + translated.height / 2;
    const rowCentre = over.rect.top + over.rect.height / 2;
    return previewCentre < rowCentre ? index : index + 1;
  };

  const handleDragMove = ({ active, over }: DragMoveEvent) => {
    if (!active.data?.current?.paletteType) return;
    const slot = paletteSlotFor(active, over);
    paletteSlotRef.current = slot;
    setPaletteSlot(slot);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    const slot = paletteSlotRef.current;
    const paletteType = active.data?.current?.paletteType as ReportSectionType | undefined;
    clearDrag();

    if (paletteType) {
      if (over && slot !== null) insertSection(paletteType, slot);
      return;
    }

    if (over && active.id !== over.id) {
      const from = sectionKeys.indexOf(String(active.id));
      const to = sectionKeys.indexOf(String(over.id));
      // A card that left the list mid-drag has no index, and splice(-1) would move the last one.
      if (from >= 0 && to >= 0) handleReorder(from, to);
    }
  };

  // dnd-kit's default announcements read the raw ids aloud ("section-14"), which name nothing a
  // screen-reader user can place. Say the section and where it sits instead.
  const describeTarget = (id: UniqueIdentifier) => {
    const index = sectionKeys.indexOf(String(id));
    if (index < 0) return 'the end of the report';
    const section = sections[index];
    const label = section.title || SECTION_CONFIG[section.type]?.label || section.type;
    return `${label}, position ${index + 1} of ${sections.length}`;
  };
  const describeDragged = (active: Active) => {
    const paletteType = active.data?.current?.paletteType as ReportSectionType | undefined;
    return paletteType ? `a new ${SECTION_CONFIG[paletteType].label} section` : describeTarget(active.id);
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${describeDragged(active)}.`,
    onDragOver: ({ active, over }) =>
      over
        ? `${describeDragged(active)} is over ${describeTarget(over.id)}.`
        : `${describeDragged(active)} is not over the report.`,
    onDragEnd: ({ active, over }) =>
      over
        ? `Dropped ${describeDragged(active)} on ${describeTarget(over.id)}.`
        : `Dropped ${describeDragged(active)} outside the report; nothing changed.`,
    onDragCancel: ({ active }) => `Cancelled dragging ${describeDragged(active)}; nothing changed.`,
  };

  // Handle section delete
  const handleDelete = (index: number) => {
    const newSections = sections.filter((_, i) => i !== index);
    const reordered = newSections.map((section, i) => ({
      ...section,
      order: i,
    }));
    setSections(reordered);
    if (sectionKeys[index] === selectedKey) setSelectedKey(null);
    setSectionKeys(sectionKeys.filter((_, i) => i !== index));
  };

  // Handle section config change
  const handleConfigChange = (index: number, config: Record<string, unknown>) => {
    const newSections = [...sections];
    newSections[index] = { ...newSections[index], config };
    setSections(newSections);
  };

  // Handle section text change — a section-level field, never part of config
  const handleTextChange = (index: number, text: string) => {
    const newSections = [...sections];
    newSections[index] = { ...newSections[index], text };
    setSections(newSections);
  };

  // Handle section title change — a section-level field, like text above.
  // Whitespace-only input stores undefined, not '': the effective-title
  // fallback (`section.title || SECTION_RENDER_TITLES[type]`) treats '' as
  // falsy already, but leaving '' in state would still make two blanked
  // sections compare as "both titled ''" instead of "both defaulted", and
  // would round-trip to the API as an explicit empty string. Non-blank input
  // is stored as typed — trimming it here on every keystroke would strip a
  // trailing space the instant it's typed, which fights a controlled input.
  const handleTitleChange = (index: number, title: string) => {
    const newSections = [...sections];
    newSections[index] = { ...newSections[index], title: title.trim() === '' ? undefined : title };
    setSections(newSections);
  };

  // Handle add section: appends to the end of the report and opens the new section's configuration.
  const handleAddSection = (type: ReportSectionType) => insertSection(type, sections.length);

  // Inserts a section at a position in the report (0 = first, sections.length = last) and opens it.
  const insertSection = (type: ReportSectionType, at: number) => {
    if (sections.length >= MAX_SECTIONS) {
      return;
    }
    // No `title` stamped here — leaving it undefined lets the card fall back to
    // config.label for display and the renderer fall back to SECTION_RENDER_TITLES
    // for the heading/anchor, which is what "leave the title blank to use the
    // default" means. Stamping the palette label here used to disagree with that
    // default for `index` (palette label "Section Index" vs rendered heading
    // "Index"), and it made every section of the same type start life
    // indistinguishable, which is exactly the setup for the duplicate-title/anchor
    // problem the title field below exists to let authors fix.
    // A comparisons section added after the shared baseline is set starts on it. Without it the
    // new section alone blocks Generate while the shared picker still reads "Applied to all".
    // Not in a template, which has neither and may legitimately be saved unpinned.
    const config = !isTemplateBuilder && type === 'comparisons' && sharedBaselineId
      ? { baselineTestRunId: sharedBaselineId }
      : undefined;
    const added: ReportSectionConfig = { type, order: at, ...(config && { config }) };
    setSections([...sections.slice(0, at), added, ...sections.slice(at)].map((s, i) => ({ ...s, order: i })));
    const [key] = freshKeys(1);
    setSectionKeys([...sectionKeys.slice(0, at), key, ...sectionKeys.slice(at)]);
    setSelectedKey(key);
  };

  /** Fills an empty canvas with a starting shape the reader can then edit. */
  const handleApplyStarterLayout = (types: readonly ReportSectionType[]) => {
    const starter = types.slice(0, MAX_SECTIONS);
    setSections(starter.map((type, order) => ({ type, order })));
    setSectionKeys(freshKeys(starter.length));
  };

  // Handle template selection and loading
  const handleLoadTemplate = async (templateId: string) => {
    // A slow answer must not land after the user closed the dialog: it would replace whatever they
    // built since the reopen.
    const load = ++templateLoad.current;
    try {
      setTemplatesLoading(true);
      setError(null);
      const detail = await getTemplate(templateId);
      if (load !== templateLoad.current) return;
      setSelectedTemplate(detail);
      const loaded = sortByOrder(detail.sections ?? []);
      setSections(loaded);
      setTemplateFingerprint(sectionsFingerprint(loaded));
      setSectionKeys(freshKeys(loaded.length));
      setShowTemplateSelector(false);
    } catch (err) {
      if (load === templateLoad.current) setError(err && typeof err === 'object' && 'message' in err ? (err as Error).message : 'Failed to load template');
    } finally {
      if (load === templateLoad.current) setTemplatesLoading(false);
    }
  };

  // Handle starting from scratch (no template)
  const handleStartFromScratch = () => {
    setSelectedTemplate(null);
    setTemplateFingerprint(null);
    setSections([]);
    setSectionKeys([]);
    setShowTemplateSelector(false);
  };

  // Handle generate or save template
  const handleGenerate = async () => {
    setIsSubmitting(true);
    setError(null);

    // Template builder mode - just return sections and styling
    if (isTemplateBuilder) {
      try {
        onTemplateBuilt?.(sections, initialStyling);
        onClose();
        setIsSubmitting(false);
      } catch (err) {
        const errorMsg = err && typeof err === 'object' && 'message' in err ? (err as Error).message : 'Failed to save template configuration';
        setError(errorMsg);
        setIsSubmitting(false);
      }
      return;
    }

    // Report generation mode
    setGenerationStatus('Starting...');

    try {
      if (!testRunId) {
        throw new Error('Test run ID is required for report generation');
      }

      const result = await generateAdHocReport({
        test_run_id: testRunId,
        // Editing a report keeps its name: the new result is its next version, not a new report.
        // Otherwise name after the source template (the meaningful differentiator) so the report
        // list is recognizable; timestamp keeps repeat runs unique. Cap the template portion at
        // 200 chars — report name is varchar(255) with a @Length(1,255) DTO guard.
        name: reportToEdit?.reportName
          ?? `${(selectedTemplate?.name ?? 'Ad-hoc report').slice(0, 200)} - ${new Date().toLocaleString()}`,
        sections,
        styling: {},
        save_as_template: saveAsTemplate,
        template_name: saveAsTemplate ? templateName.trim() : undefined,
        language: reportLanguage || undefined,
        version_of_report_id: reportToEdit?.reportId,
      });

      // Report generation started - parent component will handle polling
      onSuccess?.(result.report_id, result.job_id);
      onClose();

      // Reset state
      setIsSubmitting(false);
      setGenerationStatus('');
    } catch (err) {
      const errorMsg = err && typeof err === 'object' && 'message' in err ? (err as Error).message : 'Failed to generate report';
      setError(errorMsg);
      onError?.(errorMsg);
      setIsSubmitting(false);
      setGenerationStatus('');
    }
  };

  // ==================== Leaving with changes on top of the template ====================

  /** Does what the user asked for once the prompt is answered (or was not needed). */
  const proceedWith = (exit: TemplateChangesExit) => {
    setPendingExit(null);
    setTemplateSaveError(null);
    if (exit === 'generate') void handleGenerate();
    else if (exit === 'back-to-templates') setShowTemplateSelector(true);
    else if (exit === 'back-to-viewer') {
      // Changed sections are persisted as the report's next version; the viewer opens on it when it is ready.
      if (hasReportChanges) void handleGenerate();
      else onBackToViewer?.();
    }
    else onClose();
  };

  // A report opened from the viewer returns there instead of to a template: its header button says so.
  const viewerReturn = !isTemplateBuilder && !!reportToEdit?.returnToViewer && !!onBackToViewer;

  /** Every way out of the builder goes through here, so none of them loses changes silently. */
  const requestExit = (exit: TemplateChangesExit) => {
    if (isSubmitting || savingTemplateChanges) return;
    if (hasTemplateChanges) setPendingExit(exit);
    else proceedWith(exit);
  };

  const handleSaveTemplateChanges = async () => {
    if (!selectedTemplate || !pendingExit) return;
    const exit = pendingExit;
    setSavingTemplateChanges(true);
    setTemplateSaveError(null);
    try {
      const updated = await updateTemplate(selectedTemplate.id, {
        sections: sections.map((section, order) => ({ ...section, order })),
      });
      setSelectedTemplate(updated);
      setTemplateFingerprint(currentFingerprint);
      setTemplates((ts) => ts.map((t) => (t.id === updated.id ? { ...t, section_count: sections.length } : t)));
      proceedWith(exit);
    } catch (err) {
      setTemplateSaveError(err && typeof err === 'object' && 'message' in err ? (err as Error).message : 'Failed to update template');
    } finally {
      setSavingTemplateChanges(false);
    }
  };

  // Backdrop click and Escape. Escape during a drag is dnd-kit's cancel (see disableEscapeKeyDown).
  const handleDialogClose = () => {
    if (dragging) return;
    requestExit('close');
  };

  // An accidental browser Back would otherwise leave the page and take the changes with it.
  const handleHistoryBack = useCallback(() => setPendingExit((p) => p ?? 'close'), []);
  useHistoryBackGuard(hasTemplateChanges, handleHistoryBack);

  return (
    <ReportVariablesProvider testRunId={testRunId} enabled={open}>
    {/* Template mode has no language field, so its previews keep the organization default. */}
    <ReportLanguageContext.Provider value={isTemplateBuilder ? undefined : reportLanguage || undefined}>
    <Dialog
      open={open}
      onClose={handleDialogClose}
      disableEscapeKeyDown={dragging}
      // During a reorder drag the whole dialog drops out of hit-testing except the section list,
      // which keeps the wheel, and shows one grabbing cursor wherever the drag goes. Otherwise
      // everything under the pointer reacts to a drag in progress: rows light up, tooltips open over
      // the moving row. A keyboard drag leaves the mouse free, and Delete, Back or Cancel would pull
      // the list out from under it. dnd-kit tracks the pointer on the document, unaffected. `&&`
      // doubles the class so the rule outranks the children's own cursor and hover styles.
      sx={dragging ? {
        cursor: keyboardDrag ? undefined : 'grabbing',
        '&& *': { cursor: 'inherit', pointerEvents: 'none' },
        '&& [data-drop-canvas]': { pointerEvents: 'auto' },
      } : undefined}
      // `lg` (1200px) left ~380px of gutter either side of a 1900px screen while the
      // section configuration below — a palette column plus a three-column metric picker —
      // was squeezed into about 900px. Width is taken from the VIEWPORT instead, with a
      // ceiling so the dialog does not stretch to a silly measure on an ultrawide.
      maxWidth={false}
      fullWidth
      PaperProps={{
        sx: {
          // Every value budgets for MUI's own 32px paper margin, which `maxWidth={false}`
          // normally guards with `calc(100% - 64px)` — overriding that guard with a bare
          // `96vw` / `92vh` makes the outer box 96vw + 64px, so it overflowed the viewport
          // on anything under 1600px wide and put a horizontal scrollbar on a centred flex
          // item, with the left overhang unreachable.
          // 16px of margin each side, so the dialog takes almost the whole window: the section
          // configuration is the work surface, and a 1800px cap wasted a wide screen.
          margin: '16px',
          width: 'min(2400px, calc(100vw - 32px))',
          maxWidth: 'none',
          // No fixed pixel cap: `maxHeight: 900` threw away the bottom third of a 1440px
          // screen, which is exactly where the long section list needs the room.
          height: 'calc(100vh - 32px)',
          maxHeight: 'calc(100vh - 32px)',
        },
      }}
    >
      {/* Title */}
      {/* component="div": MUI renders DialogTitle as an <h2>, and this row carries a
          chip and a button. Nesting a control inside a heading also folded their text
          into the heading's accessible name ("Generate Report Based on X Back to
          Template"), so the heading moves to the Typography below and the rest are
          its siblings. flexWrap because the chip label is an unbounded template name. */}
      <DialogTitle
        component="div"
        sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1.5, py: 2, px: 3 }}
      >
        <DescriptionIcon sx={{ color: 'primary.main', fontSize: 28 }} />
        <Typography variant="h6" component="h2" fontWeight={500} noWrap sx={{ m: 0 }}>
          {isTemplateBuilder ? 'Configure Template Sections' : reportToEdit ? 'Edit Report' : 'Generate Report'}
        </Typography>
        {/* Provenance rides on the title row rather than a banner of its own: it is
            a fact to glance at once, and a full-width Alert above the form pushed the
            section list — the thing being worked on — most of the way off screen. */}
        {!isTemplateBuilder && selectedTemplate && !showTemplateSelector && (
          <>
            <Tooltip
              title="You are editing a copy. Changes will not affect the original template."
              arrow
            >
              {/* "Copy of" carries the reassurance in the label itself. As a tooltip
                  alone it was unreachable: a Chip with no onClick gets no tabIndex, so
                  keyboard users never focused it and touch users never hovered it, and
                  the only thing left for them was a name with no reassurance attached.
                  maxWidth so an unbounded template name ellipsizes instead of pushing
                  the Back to Template button off the row. */}
              <Chip
                size="small"
                variant="outlined"
                icon={<AssignmentIcon />}
                label={`Copy of "${selectedTemplate.name}"`}
                sx={{ maxWidth: 280, minWidth: 0 }}
              />
            </Tooltip>
            {!viewerReturn && (
              <Button size="small" sx={{ ml: 'auto' }} onClick={() => requestExit('back-to-templates')}>
                Back to Template
              </Button>
            )}
          </>
        )}
        {viewerReturn && !showTemplateSelector && (
          <Button size="small" sx={{ ml: 'auto' }} onClick={() => requestExit('back-to-viewer')}>
            Back to viewer
          </Button>
        )}
      </DialogTitle>

      {/* auto, not hidden: clipping made overflow unreachable instead of scrollable. */}
      <DialogContent sx={{ p: 0, display: 'flex', flexDirection: 'column', overflow: 'auto' }}>
        {/* Top Section: Banner and Toggle */}
        <Box sx={{ flexShrink: 0 }}>
          {/* Save as Template Toggle - only in report mode.
              Switch and name share one row: stacked, an off switch still reserved
              the height of a full-width field plus its helper text, above the
              section list that is the actual work surface. */}
          {!isTemplateBuilder && (
            <Box sx={{ mx: 3, mt: 1.5, display: 'flex', alignItems: 'flex-start', flexWrap: 'wrap', gap: 2 }}>
              {/* Language, with the template switch beneath it. */}
              <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 0.5, flexShrink: 0 }}>
                <TextField
                  select
                  size="small"
                  label="Report language"
                  value={reportLanguage}
                  onChange={(e) => setReportLanguage(e.target.value as ReportLanguage | '')}
                  sx={{ minWidth: 200 }}
                >
                  <MenuItem value="">Organization default</MenuItem>
                  {REPORT_LANGUAGES.map((lang) => (
                    <MenuItem key={lang} value={lang}>
                      {REPORT_LANGUAGE_LABELS[lang]}
                    </MenuItem>
                  ))}
                </TextField>
                <FormControlLabel
                  sx={{ mr: 0, height: 40 }}
                  control={
                    <Switch
                      checked={saveAsTemplate}
                      onChange={(e) => {
                        setSaveAsTemplate(e.target.checked);
                        if (!e.target.checked) {
                          setTemplateName(''); // Clear template name when switch is turned off
                        }
                      }}
                    />
                  }
                  label={
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      <AssignmentIcon fontSize="small" />
                      <Typography variant="body2">Save as template</Typography>
                    </Box>
                  }
                />
              </Box>
              {/* Template-level baseline picker: one place to set the baseline run for every
                  comparison section in this report. It sits on the language row to save height;
                  sections can still override it individually in their own configuration. */}
              {!showTemplateSelector && baselineSectionCount > 0 && (
                <Box sx={{ flex: '1 1 360px', minWidth: 280, px: 2, py: 1, border: '1px solid', borderColor: 'divider', borderRadius: 2 }}>
                  <Box sx={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', columnGap: 1, mb: 0.5 }}>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      Baseline Test Run
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {baselineSectionCount} section{baselineSectionCount !== 1 ? 's' : ''} in this report compare{baselineSectionCount === 1 ? 's' : ''} against a baseline run — set it once here.
                    </Typography>
                  </Box>
                  <BaselineRunSelect
                    candidates={baselineCandidates}
                    value={allOnSharedBaseline ? sharedBaselineId : undefined}
                    onChange={handleSharedBaselineChange}
                    helperText={
                      allOnSharedBaseline
                        ? `Applied to all ${baselineSectionCount} comparison section${baselineSectionCount !== 1 ? 's' : ''}`
                        : baselinesDiffer
                          ? 'Sections currently use different baselines — selecting one here overrides them all'
                          : `Select from ${baselineCandidates.length} available test runs`
                    }
                  />
                </Box>
              )}
              {saveAsTemplate && (
                <TextField
                  size="small"
                  label="Template Name"
                  value={templateName}
                  onChange={(e) => setTemplateName(e.target.value)}
                  placeholder="Enter template name..."
                  required
                  error={(saveAsTemplate && !templateName.trim()) || templateNameTaken}
                  // Kept as visible helper text, not a tooltip: the Generate Report
                  // button disables on both of these and says nothing about why, so
                  // this is the only place the reason is written down. It costs a
                  // line of height, and only in the error state.
                  helperText={
                    !templateName.trim()
                      ? 'Template name is required'
                      : templateNameTaken
                        ? 'A template with this name already exists — choose a different name'
                        : ''
                  }
                  // minWidth so the field drops to its own line on a narrow dialog
                  // instead of collapsing below the width of its own floating label.
                  sx={{ flex: 1, minWidth: 240 }}
                />
              )}
            </Box>
          )}

        </Box>

        {/* Template Selector View */}
        {!isTemplateBuilder && showTemplateSelector && (
          <Box sx={{ px: 3, py: 2, flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            <Typography variant="h6" gutterBottom>
              Choose a Starting Point
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
              Select a template to use as a starting point, or start from scratch
            </Typography>

            {templatesLoading ? (
              <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}>
                <CircularProgress />
              </Box>
            ) : (
              <Box sx={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 2 }}>
                {/* Start from Scratch Option */}
                <Box
                  component="button"
                  type="button"
                  onClick={handleStartFromScratch}
                  sx={{ ...STARTING_POINT_SX, border: '2px solid', borderColor: 'divider' }}
                >
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                    <Box
                      sx={{
                        width: 48,
                        height: 48,
                        borderRadius: 1,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        bgcolor: 'primary.light',
                        color: 'primary.contrastText',
                      }}
                    >
                      <DescriptionIcon />
                    </Box>
                    <Box sx={{ flex: 1 }}>
                      <Typography variant="subtitle1" fontWeight={600}>
                        Start from Scratch
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        Build a custom report from an empty canvas
                      </Typography>
                    </Box>
                  </Box>
                </Box>

                {/* Available Templates */}
                {templates.length > 0 && (
                  <>
                    <Typography variant="subtitle2" color="text.secondary" sx={{ mt: 2 }}>
                      Available Templates ({templates.length})
                    </Typography>
                    {templates.map((template) => (
                      <Box
                        key={template.id}
                        component="button"
                        type="button"
                        onClick={() => handleLoadTemplate(template.id)}
                        sx={{ ...STARTING_POINT_SX, border: '1px solid', borderColor: 'divider' }}
                      >
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                          <Box
                            sx={{
                              width: 48,
                              height: 48,
                              borderRadius: 1,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              bgcolor: template.is_default ? 'warning.light' : 'action.selected',
                            }}
                          >
                            {template.is_default ? <StarIcon /> : <AssignmentIcon />}
                          </Box>
                          <Box sx={{ flex: 1 }}>
                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                              <Typography variant="subtitle1" fontWeight={600}>
                                {template.name}
                              </Typography>
                              {template.is_default && (
                                <Chip label="Default" size="small" color="primary" />
                              )}
                            </Box>
                            <Typography variant="body2" color="text.secondary">
                              {template.section_count} section{template.section_count !== 1 ? 's' : ''}
                            </Typography>
                          </Box>
                        </Box>
                      </Box>
                    ))}
                  </>
                )}

                {templates.length === 0 && (
                  <Alert severity="info" sx={{ mt: 2 }}>
                    No templates available for this system/environment/workload combination.
                    You can start from scratch and save your report as a template for future use.
                  </Alert>
                )}
              </Box>
            )}
          </Box>
        )}

        {/* Main Content - Report Builder */}
        {!showTemplateSelector && (
          <DndContext
            sensors={sensors}
            collisionDetection={paletteCollisionDetection}
            onDragStart={handleDragStart}
            onDragMove={handleDragMove}
            // dnd-kit hands onDragMove the previous target on the move that changes it, so the slot
            // would trail one row behind a fast drag; onDragOver carries the new one.
            onDragOver={handleDragMove}
            onDragEnd={handleDragEnd}
            onDragCancel={clearDrag}
            accessibility={{ announcements }}
          >
          <ClearDragWhenIdle dragging={dragging} onIdle={clearDrag} />
          <Box
            sx={{
              display: 'flex',
              flexDirection: isNarrowDialog ? 'column' : 'row',
              gap: 3,
              px: 3,
              py: 2,
              flex: 1,
              minHeight: 0,
            }}
          >
            {/* Left column: the sections in this report, in order. Adding one is the dropdown above
                the list; clicking a row opens its configuration on the right, and only that one. */}
            {/* minWidth: 0 lets this flex child shrink; without it wide controls overflow the dialog. */}
            <Box
              sx={{
                flex: isNarrowDialog ? '0 0 auto' : '0 0 400px',
                minWidth: 0,
                display: 'flex',
                flexDirection: 'column',
                minHeight: 0,
              }}
            >
              {/* Heading row: title, count and Add section. The hint gets its own full-width line
                  so it never wraps into a narrow column beside the controls. */}
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1, mb: 0.5 }}>
                <Typography variant="subtitle2" fontWeight={600}>
                  Report Sections
                </Typography>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexShrink: 0 }}>
                  {sections.length >= SECTION_COUNT_VISIBLE_FROM && (
                    <Typography
                      variant="caption"
                      color={sections.length >= MAX_SECTIONS ? 'error.main' : 'text.secondary'}
                    >
                      {sections.length} / {MAX_SECTIONS} sections
                    </Typography>
                  )}
                  <AddSectionMenu onAdd={handleAddSection} disabled={sections.length >= MAX_SECTIONS} />
                </Box>
              </Box>
              <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 1 }}>
                {keyboardDrag
                  ? 'Arrow keys to move, Space to drop, Esc to cancel'
                  : 'Click a section to configure it. Drag its grip to reorder.'}
              </Typography>

              <SortableContext items={sectionKeys} strategy={verticalListSortingStrategy}>
                {/* data-drop-canvas keeps this list answering the pointer during a reorder drag. */}
                <Box
                  data-drop-canvas
                  sx={{ flex: 1, minHeight: 0, overflowY: 'auto', overflowAnchor: 'none', display: 'flex', flexDirection: 'column', gap: 1 }}
                >
                  {sections.map((section, index) => (
                    <Fragment key={sectionKeys[index]}>
                      {paletteDrag && paletteSlot === index && <InsertMarker />}
                      <SectionListRow
                        id={sectionKeys[index]}
                        section={section}
                        index={index}
                        selected={index === selectedIndex}
                        anchorWarning={anchorWarnings.get(section)}
                        onSelect={() => setSelectedKey(sectionKeys[index])}
                        onDelete={() => handleDelete(index)}
                      />
                    </Fragment>
                  ))}
                  {paletteDrag && paletteSlot === sections.length && <InsertMarker />}

                  {sections.length === 0 && (
                    <Box
                      sx={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        border: '2px dashed',
                        borderColor: 'divider',
                        borderRadius: 2,
                        p: 4,
                      }}
                    >
                      <Box sx={{ textAlign: 'center', maxWidth: 420 }}>
                        <Typography variant="body2" color="text.secondary" gutterBottom>
                          No sections yet. Add one with the button above, or start from a layout:
                        </Typography>
                        <Box sx={{ display: 'flex', gap: 1, justifyContent: 'center', flexWrap: 'wrap', mt: 2 }}>
                          {STARTER_LAYOUTS.map((layout) => (
                            <Button
                              key={layout.name}
                              size="small"
                              variant="outlined"
                              onClick={() => handleApplyStarterLayout(layout.sections)}
                            >
                              <Box sx={{ textAlign: 'left' }}>
                                <Typography variant="body2" fontWeight={600}>
                                  {layout.name}
                                </Typography>
                                <Typography variant="caption" color="text.secondary" sx={{ textTransform: 'none' }}>
                                  {layout.description}
                                </Typography>
                              </Box>
                            </Button>
                          ))}
                        </Box>
                      </Box>
                    </Box>
                  )}
                </Box>
                <ListEndDrop empty={sections.length === 0} />
              </SortableContext>
            </Box>

            {/* Right column: the configuration of the one section selected on the left, and no other.
                Keyed by the section, so a different section starts with its own form state. */}
            {/* minWidth: 0 for the same reason as the left column. */}
            <Box
              sx={{
                flex: '1 1 auto',
                minWidth: 0,
                minHeight: 0,
                display: 'flex',
                flexDirection: 'column',
                overflowY: 'auto',
              }}
            >
              {selectedIndex >= 0 ? (
                <SectionConfigPane
                  key={sectionKeys[selectedIndex]}
                  section={sections[selectedIndex]}
                  index={selectedIndex}
                  anchorWarning={anchorWarnings.get(sections[selectedIndex])}
                  onConfigChange={(config) => handleConfigChange(selectedIndex, config)}
                  onTextChange={(text) => handleTextChange(selectedIndex, text)}
                  onTitleChange={(title) => handleTitleChange(selectedIndex, title)}
                  testRunId={testRunId}
                  systemUnderTestId={scope.systemId}
                  testEnvironment={scope.testEnvironment}
                  workload={scope.workload}
                  allSections={sections}
                />
              ) : (
                <Box
                  sx={{
                    flex: 1,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    border: '2px dashed',
                    borderColor: 'divider',
                    borderRadius: 2,
                    p: 4,
                  }}
                >
                  <Typography variant="body2" color="text.secondary" textAlign="center">
                    {sections.length === 0
                      ? 'Add a section to start configuring the report.'
                      : 'Select a section on the left to configure it.'}
                  </Typography>
                </Box>
              )}
            </Box>
          </Box>
          <DragOverlay dropAnimation={null}>
            {paletteDrag ? <PalettePreview type={paletteDrag} /> : null}
          </DragOverlay>
          </DndContext>
        )}

        {/* Bottom Section: Error Display */}
        {error && (
          <Box sx={{ flexShrink: 0 }}>
            <Alert severity="error" sx={{ mx: 3, mt: 2, mb: 2 }}>
              {error}
            </Alert>
          </Box>
        )}
      </DialogContent>

      {/* Actions */}
      <DialogActions sx={{ px: 3, py: 2, borderTop: '1px solid', borderColor: 'divider', flexDirection: 'column', alignItems: 'stretch', gap: 1 }}>
        {/* Generation Status */}
        {isSubmitting && generationStatus && !isTemplateBuilder && (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 2 }}>
            <CircularProgress size={16} />
            <Typography variant="body2" color="text.secondary">
              {generationStatus}
            </Typography>
          </Box>
        )}

        {/* Action Buttons */}
        {baselineBlockReason && (
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', textAlign: 'right', mb: 1 }}>
            {baselineBlockReason}
          </Typography>
        )}
        <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1 }}>
          <Button onClick={() => requestExit('close')} disabled={isSubmitting} sx={{ textTransform: 'none' }}>
            Cancel
          </Button>
          {!showTemplateSelector && (
            <Button
              variant="contained"
              // A report saved as a NEW template is not asked about the one it started from.
              onClick={() => (saveAsTemplate ? void handleGenerate() : requestExit('generate'))}
              disabled={isSubmitting || sections.length === 0 || (saveAsTemplate && !templateName.trim()) || templateNameTaken || baselineBlockReason !== null}
              startIcon={isSubmitting ? <CircularProgress size={16} color="inherit" /> : <DescriptionIcon />}
              sx={{
                textTransform: 'none',
                fontWeight: 500,
              }}
            >
              {isSubmitting
                ? (isTemplateBuilder ? 'Saving...' : generationStatus || 'Generating...')
                : (isTemplateBuilder ? 'Save Configuration' : 'Generate Report')
              }
            </Button>
          )}
        </Box>
      </DialogActions>
    </Dialog>
    <SaveTemplateChangesDialog
      exit={pendingExit}
      templateName={selectedTemplate?.name ?? ''}
      saving={savingTemplateChanges}
      error={templateSaveError}
      onSave={() => void handleSaveTemplateChanges()}
      onDiscard={() => pendingExit && proceedWith(pendingExit)}
      onKeepEditing={() => {
        setPendingExit(null);
        setTemplateSaveError(null);
      }}
    />
    </ReportLanguageContext.Provider>
    </ReportVariablesProvider>
  );
}

// ==================== Section list and configuration ====================

interface SectionListRowProps {
  id: string;
  section: ReportSectionConfig;
  index: number;
  selected: boolean;
  anchorWarning?: string;
  onSelect: () => void;
  onDelete: () => void;
}

/**
 * One section of the report, as listed on the left: grip, name, summary, position and delete.
 * Clicking the row opens its configuration on the right; only the grip starts a drag, so a click
 * on the rest of the row never turns into one.
 */
function SectionListRow({ id, section, index, selected, anchorWarning, onSelect, onDelete }: SectionListRowProps) {
  // DB-stored templates can carry section types this build doesn't know about
  const config = SECTION_CONFIG[section.type] ?? { icon: null, label: section.type, description: '', color: '#9e9e9e' };
  const name = section.title || config.label;

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <Box
      ref={setNodeRef}
      style={style}
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 0.5,
        pr: 0.5,
        border: '1px solid',
        borderColor: selected ? 'primary.main' : 'divider',
        borderRadius: 2,
        bgcolor: selected ? 'action.selected' : 'background.paper',
        boxShadow: isDragging ? '0 4px 12px rgba(0,0,0,0.15)' : undefined,
        transition: 'border-color 0.2s, background-color 0.2s',
        '&:hover': { borderColor: 'primary.main' },
      }}
    >
      <Box
        {...attributes}
        {...listeners}
        aria-label={`Reorder ${name}`}
        sx={{
          display: 'flex',
          alignItems: 'center',
          alignSelf: 'stretch',
          pl: 1.25,
          cursor: 'grab',
          '&:active': { cursor: 'grabbing' },
        }}
      >
        <DragIcon sx={{ color: 'text.secondary' }} />
      </Box>

      <Box
        component="button"
        type="button"
        aria-pressed={selected}
        onClick={onSelect}
        sx={{
          flex: 1,
          minWidth: 0,
          display: 'flex',
          alignItems: 'center',
          gap: 1.5,
          py: 1.5,
          px: 0.5,
          border: 0,
          bgcolor: 'transparent',
          color: 'inherit',
          font: 'inherit',
          textAlign: 'left',
          cursor: 'pointer',
          '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2, borderRadius: 1 },
        }}
      >
        <Box
          sx={{
            width: 36,
            height: 36,
            flexShrink: 0,
            borderRadius: '50%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            bgcolor: `${config.color}15`,
            color: config.color,
          }}
        >
          {config.icon}
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          {/*
            Deliberately `config.label` (the palette label, e.g. "Header"),
            NOT `SECTION_RENDER_TITLES[type]` (the rendered heading, e.g.
            "Report Header") used by the title field's placeholder in the
            configuration pane. This row is the builder's own chrome — it names
            the section the way the add menu does — while the placeholder previews
            what the report will actually show. They intentionally diverge for
            `header` and `index`; see the `SECTION_RENDER_TITLES` doc comment in
            packages/shared/src/types/reports.types.ts. Do not "fix" this to
            match the placeholder — that breaks the placeholder's job instead.
          */}
          <Typography variant="body2" fontWeight={600} sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
            {name}
            {/* The title field with the full explanation lives in the configuration pane, so without
                this the warning is invisible until the author opens the one section that has it. */}
            {anchorWarning && (
              <Tooltip title={anchorWarning}>
                <WarningAmberIcon
                  fontSize="inherit"
                  color="error"
                  aria-label="Link target problem"
                  sx={{ flexShrink: 0 }}
                />
              </Tooltip>
            )}
          </Typography>
          <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
            {sectionSummary(section) ?? config.description}
          </Typography>
        </Box>

        <Box
          sx={{
            width: 26,
            height: 26,
            flexShrink: 0,
            borderRadius: '50%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            bgcolor: config.color,
            color: '#fff',
            fontWeight: 700,
            fontSize: '0.8125rem',
          }}
        >
          {index + 1}
        </Box>
      </Box>

      <IconButton
        size="small"
        aria-label={`Delete ${name}`}
        onClick={onDelete}
        sx={{
          color: 'text.secondary',
          '&:hover': {
            color: 'error.main',
          },
        }}
      >
        <DeleteIcon />
      </IconButton>
    </Box>
  );
}

interface SectionConfigPaneProps {
  section: ReportSectionConfig;
  index: number;
  anchorWarning?: string;
  onConfigChange: (config: Record<string, unknown>) => void;
  onTextChange: (text: string) => void;
  onTitleChange: (title: string) => void;
  testRunId?: string;
  systemUnderTestId?: string;
  testEnvironment?: string;
  workload?: string;
  /** The builder's full, ordered section list — feeds the link-target picker in each MarkdownField. */
  allSections: ReportSectionConfig[];
}

/** The configuration of the one section open beside the list. Only this section's form is mounted. */
function SectionConfigPane({
  section,
  index,
  anchorWarning,
  onConfigChange,
  onTextChange,
  onTitleChange,
  testRunId,
  systemUnderTestId,
  testEnvironment,
  workload,
  allSections,
}: SectionConfigPaneProps) {
  // DB-stored templates can carry section types this build doesn't know about
  const config = SECTION_CONFIG[section.type] ?? { icon: null, label: section.type, description: '', color: '#9e9e9e' };

  const renderConfigForm = () => {
    const sectionConfig = (section.config || {}) as Record<string, unknown>;
    const text = getSectionText(section);

    // Each *ConfigForm declares its own concrete config type, while this dispatcher
    // is deliberately type-erased and hands the same callback to every one of them. Under
    // strictFunctionTypes those narrower parameter types are contravariant, so the
    // erasure is stated once here instead of cast at every call site.
    const handleChange = <T extends object>(config: T) =>
      onConfigChange(config as Record<string, unknown>);

    switch (section.type) {
      case 'header':
        return <HeaderConfigForm config={sectionConfig} onChange={handleChange} text={text} onTextChange={onTextChange} testRunId={testRunId} allSections={allSections} />;
      case 'index':
        return <IndexConfigForm text={text} onTextChange={onTextChange} testRunId={testRunId} allSections={allSections} />;
      case 'text_block':
        return <TextBlockConfigForm config={sectionConfig} onChange={handleChange} testRunId={testRunId} allSections={allSections} />;
      case 'slo':
        return <SloConfigForm config={sectionConfig} onChange={handleChange} text={text} onTextChange={onTextChange} testRunId={testRunId} allSections={allSections} />;
      case 'apdex':
        return <ApdexConfigForm config={sectionConfig} onChange={handleChange} text={text} onTextChange={onTextChange} testRunId={testRunId} allSections={allSections} />;
      case 'transaction_response_times':
        return <TransactionResponseTimesConfigForm config={sectionConfig} onChange={handleChange} text={text} onTextChange={onTextChange} testRunId={testRunId} allSections={allSections} />;
      case 'regressions':
        return <RegressionsConfigForm config={sectionConfig} onChange={handleChange} text={text} onTextChange={onTextChange} testRunId={testRunId} allSections={allSections} />;
      case 'graphs':
        return <GraphsConfigForm config={sectionConfig} onChange={handleChange} text={text} onTextChange={onTextChange} testRunId={testRunId} allSections={allSections} />;
      case 'awr':
        return <AwrConfigForm config={sectionConfig} onChange={handleChange} text={text} onTextChange={onTextChange} testRunId={testRunId} allSections={allSections} />;
      case 'trends':
        return <TrendsConfigForm config={sectionConfig} onChange={handleChange} text={text} onTextChange={onTextChange} testRunId={testRunId} systemUnderTestId={systemUnderTestId} testEnvironment={testEnvironment} workload={workload} allSections={allSections} />;
      case 'comparisons':
        return <ComparisonsConfigForm config={sectionConfig} onChange={handleChange} text={text} onTextChange={onTextChange} testRunId={testRunId} systemUnderTestId={systemUnderTestId} testEnvironment={testEnvironment} workload={workload} allSections={allSections} />;
      case 'top_10_lists':
        return <Top10ListsConfigForm config={sectionConfig} onChange={handleChange} text={text} onTextChange={onTextChange} testRunId={testRunId} allSections={allSections} />;
      case 'error_analysis':
        return <ErrorAnalysisConfigForm config={sectionConfig} onChange={handleChange} text={text} onTextChange={onTextChange} testRunId={testRunId} allSections={allSections} />;
      case 'dynatrace_hosts':
        return <DynatraceHostsConfigForm config={sectionConfig} onChange={handleChange} text={text} onTextChange={onTextChange} testRunId={testRunId} systemUnderTestId={systemUnderTestId} testEnvironment={testEnvironment} workload={workload} allSections={allSections} />;
      case 'comments':
        return <CommentsConfigForm config={sectionConfig} onChange={handleChange} text={text} onTextChange={onTextChange} testRunId={testRunId} allSections={allSections} />;
      case 'loki_logs':
        return <LokiLogsConfigForm config={sectionConfig} onChange={handleChange} text={text} onTextChange={onTextChange} testRunId={testRunId} allSections={allSections} />;
      case 'elasticsearch_logs':
        return <ElasticsearchLogsConfigForm config={sectionConfig} onChange={handleChange} text={text} onTextChange={onTextChange} testRunId={testRunId} allSections={allSections} />;
      case 'distributed_tracing':
        return <DistributedTracingConfigForm config={sectionConfig} onChange={handleChange} text={text} onTextChange={onTextChange} testRunId={testRunId} systemUnderTestId={systemUnderTestId} testEnvironment={testEnvironment} workload={workload} allSections={allSections} />;
      default:
        return null;
    }
  };

  return (
    <Box sx={{ p: 2, border: '1px solid', borderColor: 'divider', borderRadius: 2, bgcolor: 'background.paper' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 1.5 }}>
        <Box
          sx={{
            width: 32,
            height: 32,
            flexShrink: 0,
            borderRadius: '50%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            bgcolor: `${config.color}15`,
            color: config.color,
          }}
        >
          {config.icon}
        </Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="subtitle1" fontWeight={600} noWrap>
            {`${index + 1}. ${section.title || config.label}`}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {config.description}
          </Typography>
        </Box>
      </Box>

      {/* Section title — the only place an author can give a section a
          distinct title, which is what makes duplicate-title anchors
          (e.g. two "Custom Graphs" sections) avoidable rather than just
          flagged. Blank means "use the default heading", so the
          placeholder shows exactly that default. */}
      <TextField
        label="Section Title"
        value={section.title ?? ''}
        onChange={(e) => onTitleChange(e.target.value)}
        placeholder={SECTION_RENDER_TITLES[section.type] ?? config.label}
        error={Boolean(anchorWarning)}
        helperText={
          anchorWarning ??
          'Shown as the section heading and used to build its link anchor. Leave blank to use the default.'
        }
        fullWidth
        size="small"
        sx={{ mb: 1.5 }}
      />
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
        <SettingsIcon fontSize="small" sx={{ color: 'text.secondary' }} />
        <Typography variant="caption" fontWeight={600} textTransform="uppercase">
          Section Configuration
        </Typography>
      </Box>
      {sectionTakesComments(section.type) && (
        <Tooltip describeChild title="Comments made on the matching card of the run page are printed as text at the end of this section.">
          <FormControlLabel
            sx={{ mb: 1 }}
            control={
              <Switch
                checked={includesComments(section.config as Record<string, unknown> | undefined)}
                // On is the default and is stored as no key, so switching off and on again is no change.
                onChange={(e) => onConfigChange({ ...section.config, includeComments: e.target.checked ? undefined : false })}
              />
            }
            label="Include comments"
          />
        </Tooltip>
      )}
      <SectionTitleProvider value={section.title}>{renderConfigForm()}</SectionTitleProvider>
    </Box>
  );
}

/**
 * The line where a section dragged from the Add section menu will land. It takes no height of its
 * own: the negative margins cancel the list's gaps around it, so the rows do not jump as it appears.
 */
function InsertMarker() {
  return (
    <Box aria-hidden sx={{ position: 'relative', height: 0, my: -0.5 }}>
      <Box sx={{ position: 'absolute', left: 0, right: 0, top: -1.5, height: 3, borderRadius: 2, bgcolor: 'primary.main' }} />
    </Box>
  );
}

/** The droppable after the last row: dropping a section here appends it to the report. */
function ListEndDrop({ empty }: { empty: boolean }) {
  const { setNodeRef } = useDroppable({ id: LIST_END_ID });
  return <Box ref={setNodeRef} sx={{ height: empty ? 120 : 24, flexShrink: 0 }} />;
}

/** What follows the pointer while a section is dragged in from the Add section menu. */
function PalettePreview({ type }: { type: ReportSectionType }) {
  const config = SECTION_CONFIG[type];
  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 1.5,
        width: 300,
        px: 1.5,
        py: 1,
        border: '1px solid',
        borderColor: 'primary.main',
        borderRadius: 2,
        bgcolor: 'background.paper',
        boxShadow: '0 4px 12px rgba(0,0,0,0.25)',
        cursor: 'grabbing',
      }}
    >
      <Box sx={{ color: config.color, display: 'flex' }}>{config.icon}</Box>
      <Typography variant="body2" fontWeight={600}>
        {config.label}
      </Typography>
    </Box>
  );
}

export default GenerateReportDialog;
