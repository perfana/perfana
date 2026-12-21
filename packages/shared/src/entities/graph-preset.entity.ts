import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';

export interface SeriesConfig {
  dashboardId: string;
  dashboardLabel: string;
  panelId: number;
  panelTitle: string;
  metricName: string;
  source: 'grafana' | 'dynatrace';
  yAxisFormat?: string;
}

export interface ChartOptions {
  /**
   * How the Graphs card laid the Y axes out when the preset was saved: one overlaid pair,
   * or a lane per unit family. Absent on every preset saved before the chart standard, and
   * read back as `overlay`.
   */
  axisMode?: 'overlay' | 'split';
  /** The chart's title when saved. Absent on older presets, which fall back to the preset name. */
  title?: string;
  /** Room for the next chart-level option without a migration. */
  [key: string]: unknown;
}

@Entity('graph_presets')
@Index(['name'])
@Index(['isGlobal'])
@Index(['userId'])
@Index(['testRunId'], { where: 'test_run_id IS NOT NULL' })
@Index(['userId', 'testRunId'])
export class GraphPreset {
  // Phase 5a — fields surfaced in audit-log diffs. Ownership / org / team
  // columns and timestamps are intentionally excluded; they are emitted via
  // dedicated columns on the audit row.
  static auditableFields = [
    'name',
    'description',
    'testRunId',
    'userId',
    'seriesConfig',
    'chartOptions',
    'isGlobal',
  ] as const;

  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 255 })
  name!: string;

  @Column({ type: 'text', nullable: true })
  description?: string;

  @Column({ name: 'test_run_id', type: 'varchar', length: 255, nullable: true })
  testRunId?: string;

  @Column({ name: 'user_id', type: 'varchar', length: 255 })
  userId!: string;

  @Column({ name: 'series_config', type: 'jsonb' })
  seriesConfig!: SeriesConfig[];

  @Column({ name: 'chart_options', type: 'jsonb', nullable: true })
  chartOptions?: ChartOptions;

  @Column({ name: 'is_global', type: 'boolean', default: false })
  isGlobal!: boolean;

  // Ownership tracking (RBAC Phase 2)
  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', nullable: true, name: 'team_id' })
  teamId?: string;

  @Column({ type: 'varchar', length: 255, nullable: true, name: 'created_by' })
  createdBy?: string;

  /** 'agent' when the AI agent or an API key saved it (migration 1857); set from the caller, never the request. */
  @Column({ name: 'author_kind', type: 'varchar', length: 16, default: 'user' })
  authorKind!: 'user' | 'agent';

  @Column({ type: 'varchar', length: 255, nullable: true, name: 'updated_by' })
  updatedBy?: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp with time zone' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp with time zone' })
  updatedAt!: Date;
}
