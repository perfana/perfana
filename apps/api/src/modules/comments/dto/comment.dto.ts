import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { SeriesConfigDto } from '../../graph-presets/dto/create-graph-preset.dto';
import { CompareSeriesConfig } from '../../compare-presets/dto/create-compare-preset.dto';
import {
  COMMENT_BODY_MAX_LENGTH,
  COMMENT_CARD_KEYS,
  CONFIG_VIEW_VALUE_MAX_LENGTH,
  DIFF_VIEW_SUMMARY_MAX_LENGTH,
  COMMENT_TAGS,
  COMMENT_CLIENT_REF_MAX_LENGTH,
  COMMENT_MENTIONS_MAX,
  type CommentAuthorKind,
  type CommentCardKey,
  type CommentMention,
  type CommentTag,
} from '@perfana/shared/constants/comment-cards';

const TAG_DESCRIPTION =
  'What the root comment is in an analysis: symptom, hypothesis, evidence, ruled-out, root-cause or action. ' +
  'Roots only (a tag on a reply is a 400).';

const MENTIONS_DESCRIPTION =
  'User ids (from `GET /test-runs/:id/comments/mentionable`) of the people the text names as `@name`. ' +
  'One whose `@name` is not in the text is dropped; one who cannot see the run is a 400. Ignored for API keys and agents.';

/** Most series a marker records; mirrors the web's LINK_WILDCARD_MAX_SERIES. */
export const MARKER_MAX_SERIES = 50;
/** Byte cap on a stored chart context (design R3-15); checked on the serialised JSON. */
export const CHART_CONTEXT_MAX_BYTES = 64 * 1024;

/**
 * The chart types a Graphs or Compare card draws with (the web's `GraphChartType`). Declared on
 * the view DTOs so a value outside the set is refused rather than stored.
 */
export const CHART_TYPES = ['line', 'step', 'area', 'bars', 'points', 'summary'] as const;

/**
 * The Graphs view a marker was placed on, replayed by "Restore view" and the deep link.
 * `series` uses the graph-preset series shape, so replay is the preset load path.
 */
export class ChartContextDto {
  @ApiProperty({ type: [SeriesConfigDto], maxItems: MARKER_MAX_SERIES })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MARKER_MAX_SERIES)
  @ValidateNested({ each: true })
  @Type(() => SeriesConfigDto)
  series!: SeriesConfigDto[];

  @ApiPropertyOptional({ description: 'Zoom window [from, to] as ISO timestamps; absent = the whole run', type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(2)
  @IsISO8601({}, { each: true })
  xRange?: [string, string];

  @ApiPropertyOptional({ enum: ['overlay', 'split'] })
  @IsOptional()
  @IsIn(['overlay', 'split'])
  axisMode?: 'overlay' | 'split';

  @ApiPropertyOptional({ maxLength: 255 })
  @IsOptional()
  @IsString()
  @Length(0, 255)
  title?: string;

  @ApiPropertyOptional({ enum: CHART_TYPES, description: 'The chart type the card drew with; absent = line' })
  @IsOptional()
  @IsIn(CHART_TYPES)
  chartType?: (typeof CHART_TYPES)[number];
}

/** A Trends series, as the Trends card's presets store it. */
export class TrendsSeriesDto {
  @IsString() @Length(1, 255) dashboardId!: string;
  @IsOptional() @IsString() @Length(0, 255) dashboardLabel?: string;
  @IsNumber() panelId!: number;
  @IsOptional() @IsString() @Length(0, 255) panelTitle?: string;
  @IsString() @Length(1, 1024) metricName!: string;
  @IsString() @Length(1, 64) source!: string;
  @IsOptional() @IsString() @Length(0, 64) yAxisFormat?: string;
  @IsOptional() @IsString() @Length(0, 64) metricsSourceId?: string;
  @IsOptional() @IsBoolean() isAggregated?: boolean;
  @IsOptional() @IsInt() colorSlot?: number;
  @IsOptional() @IsBoolean() hidden?: boolean;
}

/** The Trends view a comment was written on: series, run window and aggregation. */
export class TrendsChartContextDto {
  @ApiProperty({ type: [TrendsSeriesDto], maxItems: MARKER_MAX_SERIES })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MARKER_MAX_SERIES)
  @ValidateNested({ each: true })
  @Type(() => TrendsSeriesDto)
  series!: TrendsSeriesDto[];

  @ApiProperty({ description: "The time range option's label, e.g. 'Last week' or 'Custom'", maxLength: 64 })
  @IsString()
  @Length(1, 64)
  timeRange!: string;

  @ApiPropertyOptional({ description: 'The custom window [from, to] when timeRange is Custom', type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(2)
  @IsISO8601({}, { each: true })
  customRange?: [string, string];

  @ApiProperty({ description: 'Aggregation evaluated per run, e.g. avg or p95', maxLength: 32 })
  @IsString()
  @Length(1, 32)
  evaluateType!: string;

  @ApiPropertyOptional({ enum: ['line', 'bars'], description: 'The chart type the trend drew with; absent = line' })
  @IsOptional()
  @IsIn(['line', 'bars'])
  chartType?: 'line' | 'bars';
}

/** The Compare view a comment was written on: series and baseline. */
export class CompareChartContextDto {
  @ApiProperty({ type: [CompareSeriesConfig], maxItems: MARKER_MAX_SERIES })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MARKER_MAX_SERIES)
  @ValidateNested({ each: true })
  @Type(() => CompareSeriesConfig)
  series!: CompareSeriesConfig[];

  @ApiPropertyOptional({ description: "The baseline run id, or 'control-group'; absent = none picked", maxLength: 255 })
  @IsOptional()
  @IsString()
  @Length(1, 255)
  baselineTestRunId?: string;

  @ApiPropertyOptional({ enum: CHART_TYPES, description: 'The chart type the comparison drew with; absent = line' })
  @IsOptional()
  @IsIn(CHART_TYPES)
  chartType?: (typeof CHART_TYPES)[number];
}

/**
 * What a Configuration item comment was written against: the run the card compared with and
 * the item's status and values in that comparison, so the comment stays readable after the
 * comparison moves on. Values are null when the key is absent from that side.
 */
export class ConfigChartContextDto {
  @ApiPropertyOptional({ description: 'The run the card compared with; absent = none picked', maxLength: 255 })
  @IsOptional()
  @IsString()
  @Length(1, 255)
  comparedToTestRunId?: string;

  @ApiProperty({ enum: ['changed', 'expected', 'new', 'removed', 'same'] })
  @IsIn(['changed', 'expected', 'new', 'removed', 'same'])
  status!: 'changed' | 'expected' | 'new' | 'removed' | 'same';

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: CONFIG_VIEW_VALUE_MAX_LENGTH })
  @IsOptional()
  @IsString()
  @Length(0, CONFIG_VIEW_VALUE_MAX_LENGTH)
  currentValue?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: CONFIG_VIEW_VALUE_MAX_LENGTH })
  @IsOptional()
  @IsString()
  @Length(0, CONFIG_VIEW_VALUE_MAX_LENGTH)
  previousValue?: string | null;
}

/**
 * What a Distributed tracing or Pyroscope comment was written on while the card's diff tab was
 * open: the baseline run and, on tracing, a text summary of the Compare Traces result.
 */
export class DiffChartContextDto {
  @ApiProperty({ enum: ['diff', 'summary'] })
  @IsIn(['diff', 'summary'])
  view!: 'diff' | 'summary';

  @ApiPropertyOptional({ description: 'Run mode: the baseline run\'s time range, [from, to] seconds from the run start', type: [Number] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(2)
  @IsInt({ each: true })
  @Min(0, { each: true })
  baselineRangeSeconds?: [number, number];

  @ApiPropertyOptional({ description: 'Run mode: this run\'s time range, [from, to] seconds from the run start', type: [Number] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(2)
  @IsInt({ each: true })
  @Min(0, { each: true })
  currentRangeSeconds?: [number, number];

  @ApiPropertyOptional({ description: 'Tracing: the summary\'s slider window, [from, to] seconds from the run start', type: [Number] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(2)
  @IsInt({ each: true })
  @Min(0, { each: true })
  timeWindowSeconds?: [number, number];

  @ApiPropertyOptional({ description: 'Tracing: scenario filter', maxLength: 255 })
  @IsOptional() @IsString() @Length(1, 255)
  scenario?: string;

  @ApiPropertyOptional({ description: 'Tracing: transaction filter', maxLength: 255 })
  @IsOptional() @IsString() @Length(1, 255)
  transaction?: string;

  @ApiPropertyOptional({ description: 'Tracing: sampler filter', maxLength: 255 })
  @IsOptional() @IsString() @Length(1, 255)
  sampler?: string;

  @ApiPropertyOptional({ description: 'Tracing: minimum duration filter, as typed', maxLength: 32 })
  @IsOptional() @IsString() @Length(1, 32)
  minDuration?: string;

  @ApiPropertyOptional({ description: 'Tracing: maximum duration filter, as typed', maxLength: 32 })
  @IsOptional() @IsString() @Length(1, 32)
  maxDuration?: string;

  @ApiPropertyOptional({ description: 'The baseline run compared with; absent = none picked', maxLength: 255 })
  @IsOptional()
  @IsString()
  @Length(1, 255)
  baselineTestRunId?: string;

  @ApiPropertyOptional({ description: 'Two time ranges of this run compared: the baseline range, [from, to] seconds from the run start', type: [Number] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(2)
  @IsInt({ each: true })
  @Min(0, { each: true })
  baselineWindowSeconds?: [number, number];

  @ApiPropertyOptional({ description: 'The compared range, [from, to] seconds from the run start', type: [Number] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(2)
  @IsInt({ each: true })
  @Min(0, { each: true })
  currentWindowSeconds?: [number, number];

  @ApiPropertyOptional({ description: 'The Compare Traces result on screen, as plain text', maxLength: DIFF_VIEW_SUMMARY_MAX_LENGTH })
  @IsOptional()
  @IsString()
  @Length(1, DIFF_VIEW_SUMMARY_MAX_LENGTH)
  resultSummary?: string;
}

/**
 * What an Anomaly detection comment was written on: the table's filters. "Show in context" opens
 * the card with them, so a comment on "the 14 regressions" shows those 14 rows. Absent = All.
 */
export class AnomalyChartContextDto {
  @ApiPropertyOptional({ description: 'Conclusion filter, e.g. "regression", "increase"', maxLength: 64 })
  @IsOptional() @IsString() @Length(1, 64)
  conclusion?: string;

  @ApiPropertyOptional({ description: 'Classification filter', maxLength: 255 })
  @IsOptional() @IsString() @Length(1, 255)
  classification?: string;

  @ApiPropertyOptional({ description: 'Dashboard filter (dashboard label)', maxLength: 255 })
  @IsOptional() @IsString() @Length(1, 255)
  dashboard?: string;

  @ApiPropertyOptional({ description: 'Panel filter (panel title); only with a dashboard', maxLength: 255 })
  @IsOptional() @IsString() @Length(1, 255)
  panel?: string;
}

/** Which view shape a card's comments record. Other cards record none. */
export const CHART_CONTEXT_DTO_BY_CARD = {
  graphs: ChartContextDto,
  trends: TrendsChartContextDto,
  compare: CompareChartContextDto,
  config: ConfigChartContextDto,
  'distributed-tracing': DiffChartContextDto,
  pyroscope: DiffChartContextDto,
  anomaly: AnomalyChartContextDto,
} as const;

export class CreateCommentDto {
  @ApiPropertyOptional({ enum: COMMENT_CARD_KEYS, description: 'The card the comment belongs to. Required unless `anchor` names it.' })
  // Optional only with an anchor, which implies its card; the service checks the two agree.
  @ValidateIf((o: CreateCommentDto) => o.anchor === undefined || o.card !== undefined)
  @IsIn(COMMENT_CARD_KEYS as string[])
  card!: CommentCardKey;

  @ApiProperty({ minLength: 1, maxLength: COMMENT_BODY_MAX_LENGTH })
  @IsString()
  @Length(1, COMMENT_BODY_MAX_LENGTH)
  body!: string;

  @ApiPropertyOptional({ description: 'Root comment this replies to. Threads are one level deep.' })
  @IsOptional()
  @IsUUID()
  parentId?: string;

  @ApiPropertyOptional({
    description: 'Anchor a root comment to one item of the card (a row key the card builds). Not allowed on a reply.',
    maxLength: 1024,
  })
  @IsOptional()
  @IsString()
  @Length(1, 1024)
  itemKey?: string;

  @ApiPropertyOptional({ description: 'What the anchored item is called, shown with the thread. Required with itemKey.', maxLength: 255 })
  @IsOptional()
  @IsString()
  @Length(1, 255)
  itemLabel?: string;

  @ApiPropertyOptional({ description: 'Makes this root a numbered graph marker (Graphs card only). Required with chartContext.' })
  @IsOptional()
  @IsISO8601()
  markerTime?: string;

  @ApiPropertyOptional({
    description:
      "The card's view when the comment was written (Graphs, Trends and Compare roots, Distributed tracing and Pyroscope roots written on the diff tab, and Configuration item roots; required with markerTime). " +
      'Its shape depends on the card: ChartContextDto, TrendsChartContextDto, CompareChartContextDto, DiffChartContextDto or ConfigChartContextDto. ' +
      'Validated by the service against that class, because one nested type here would have the whitelist strip the other cards\' fields.',
  })
  @IsOptional()
  @IsObject()
  chartContext?: Record<string, unknown>;

  @ApiPropertyOptional({ enum: COMMENT_TAGS, nullable: true, description: `${TAG_DESCRIPTION} Absent or null = untagged.` })
  @IsOptional()
  @IsIn(COMMENT_TAGS as readonly string[] as string[])
  tag?: CommentTag | null;

  @ApiPropertyOptional({
    description:
      'What a root comment is about, named rather than keyed: the API resolves it into the card, item key, label and ' +
      'recorded view, and answers 400 naming anything not found in the run. One of ' +
      "`{type:'card',card}`, `{type:'transaction',name,scenario?}`, `{type:'config',key,comparedToTestRunId?}`, " +
      "`{type:'dashboard',applicationDashboardId}`, `{type:'slo',checkResultId}`, " +
      "`{type:'marker',time,series:[{dashboardLabel,panelId,metricName,applicationDashboardId?}],range?}`. " +
      'Not allowed with itemKey, itemLabel, markerTime, chartContext or parentId.',
  })
  @IsOptional()
  @IsObject()
  anchor?: Record<string, unknown>;

  @ApiPropertyOptional({
    description:
      'Idempotency key, for API keys with the comments:write role: a repeat with the same value on the same run ' +
      'returns the first comment (200) instead of a second one. Ignored for signed-in users.',
    maxLength: COMMENT_CLIENT_REF_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @Length(1, COMMENT_CLIENT_REF_MAX_LENGTH)
  clientRef?: string;

  @ApiPropertyOptional({ type: [String], maxItems: COMMENT_MENTIONS_MAX, description: MENTIONS_DESCRIPTION })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(COMMENT_MENTIONS_MAX)
  @IsString({ each: true })
  @Length(1, 255, { each: true })
  mentionedUserIds?: string[];
}

/**
 * The author's own text and tag (design R5, grown by the tags design); any other key is stripped
 * by the global ValidationPipe. At least one of the two must be sent. An absent key leaves the
 * stored value alone; `tag: null` clears the tag, `body: null` is refused.
 */
export class UpdateCommentDto {
  @ApiPropertyOptional({ minLength: 1, maxLength: COMMENT_BODY_MAX_LENGTH, description: 'New text; sets editedAt.' })
  // ValidateIf rather than IsOptional: IsOptional would also let an explicit null through.
  @ValidateIf((o: UpdateCommentDto) => o.body !== undefined)
  @IsString()
  @Length(1, COMMENT_BODY_MAX_LENGTH)
  body?: string;

  @ApiPropertyOptional({
    enum: COMMENT_TAGS,
    nullable: true,
    description: `${TAG_DESCRIPTION} null clears it. A tag-only change does not set editedAt: "(edited)" is about the text.`,
  })
  @IsOptional()
  @IsIn(COMMENT_TAGS as readonly string[] as string[])
  tag?: CommentTag | null;

  @ApiPropertyOptional({ type: [String], maxItems: COMMENT_MENTIONS_MAX, description: MENTIONS_DESCRIPTION })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(COMMENT_MENTIONS_MAX)
  @IsString({ each: true })
  @Length(1, 255, { each: true })
  mentionedUserIds?: string[];
}

/** A reply addressed by its root's id (`POST /comments/:id/replies`). */
export class ReplyCommentDto {
  @ApiProperty({ minLength: 1, maxLength: COMMENT_BODY_MAX_LENGTH })
  @IsString()
  @Length(1, COMMENT_BODY_MAX_LENGTH)
  body!: string;

  @ApiPropertyOptional({ description: 'Idempotency key, for API keys; ignored for signed-in users', maxLength: COMMENT_CLIENT_REF_MAX_LENGTH })
  @IsOptional()
  @IsString()
  @Length(1, COMMENT_CLIENT_REF_MAX_LENGTH)
  clientRef?: string;

  @ApiPropertyOptional({ type: [String], maxItems: COMMENT_MENTIONS_MAX, description: MENTIONS_DESCRIPTION })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(COMMENT_MENTIONS_MAX)
  @IsString({ each: true })
  @Length(1, 255, { each: true })
  mentionedUserIds?: string[];
}

export class MarkSeenDto {
  @ApiProperty({ enum: COMMENT_CARD_KEYS })
  @IsIn(COMMENT_CARD_KEYS as string[])
  card!: CommentCardKey;
}

export interface CommentResponse {
  id: string;
  testRunId: string;
  cardKey: string;
  parentId: string | null;
  /** The card item a root is anchored to; replies carry their root's. */
  itemKey: string | null;
  itemLabel: string | null;
  /** null when the comment was deleted. */
  body: string | null;
  /** The people the text names with `@`; empty when the comment was deleted. */
  mentions: CommentMention[];
  deleted: boolean;
  authorId: string;
  authorName: string;
  /** `agent` when an API key with the comments:write role wrote it; the UI shows an AI chip. */
  authorKind: CommentAuthorKind;
  markerSeq: number | null;
  markerTime: string | null;
  chartContext: Record<string, unknown> | null;
  /** A root's tag; null when untagged and on every reply. Kept when the comment is deleted. */
  tag: CommentTag | null;
  createdAt: string;
  editedAt: string | null;
}

export interface CommentThreadResponse extends CommentResponse {
  replies: CommentResponse[];
  /**
   * The stories this root is a step of, among those the caller can see (published, or their own
   * drafts); absent when none. Lets the drawer name them before a delete.
   */
  stories?: { id: string; title: string; position: number }[];
}
