import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, ManyToOne, JoinColumn, Index } from 'typeorm';
import { ApplicationDashboard } from './application-dashboard.entity';
import { MetricsSource } from './metrics-source.entity';

@Entity('trends_filter_presets')
@Index(['name'])
@Index(['presetType'])
@Index(['isGlobal'])
@Index(['createdBy'])
@Index(['applicationDashboardId'], { where: 'application_dashboard_id IS NOT NULL' })
@Index(['createdForTestRunId'], { where: 'created_for_test_run_id IS NOT NULL' })
export class TrendsFilterPreset {
  // Phase 5a — fields surfaced in audit-log diffs. Ownership / org / team
  // columns and timestamps are intentionally excluded; they are emitted via
  // dedicated columns on the audit row.
  static auditableFields = [
    'name',
    'description',
    'presetType',
    'applicationDashboardId',
    'metricsSourceId',
    'panelId',
    'panelTitle',
    'evaluateType',
    'source',
    'dashboardLabel',
    'seriesConfig',
    'createdForTestRunId',
    'isGlobal',
    'timeRangeUnit',
    'timeRangeValue',
    'timeRangeFrom',
    'timeRangeTo',
  ] as const;

  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 255 })
  name!: string;

  @Column({ type: 'text', nullable: true })
  description?: string;

  @Column({ name: 'preset_type', type: 'varchar', length: 20, default: 'generic' })
  presetType!: string;

  @Column({ name: 'application_dashboard_id', type: 'uuid', nullable: true })
  applicationDashboardId?: string;

  @Column({ name: 'metrics_source_id', type: 'uuid', nullable: true })
  metricsSourceId?: string;

  @Column({ name: 'panel_id', type: 'integer', nullable: true })
  panelId?: number;

  @Column({ name: 'panel_title', type: 'varchar', length: 255, nullable: true })
  panelTitle?: string;

  @Column({ name: 'evaluate_type', type: 'varchar', length: 20, nullable: true, default: 'avg' })
  evaluateType?: string;

  @Column({ name: 'source', type: 'varchar', length: 20, nullable: true, default: 'grafana' })
  source?: string;

  /** The card's time range (migration 1860): 'days' | 'months' with `timeRangeValue`, or 'custom' with the dates. NULL = none saved. */
  @Column({ name: 'time_range_unit', type: 'varchar', length: 10, nullable: true })
  timeRangeUnit?: 'days' | 'months' | 'custom' | null;

  @Column({ name: 'time_range_value', type: 'int', nullable: true })
  timeRangeValue?: number | null;

  @Column({ name: 'time_range_from', type: 'timestamptz', nullable: true })
  timeRangeFrom?: Date | null;

  @Column({ name: 'time_range_to', type: 'timestamptz', nullable: true })
  timeRangeTo?: Date | null;

  @Column({ name: 'dashboard_label', type: 'varchar', length: 255, nullable: true })
  dashboardLabel?: string;

  @Column({ name: 'series_config', type: 'jsonb', nullable: true })
  seriesConfig?: Record<string, unknown>[];

  @Column({ name: 'created_for_test_run_id', type: 'varchar', length: 255, nullable: true })
  createdForTestRunId?: string;

  @Column({ name: 'is_global', type: 'boolean', default: false })
  isGlobal!: boolean;

  // Ownership tracking (RBAC Phase 2)
  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', nullable: true, name: 'team_id' })
  teamId?: string;

  @Column({ name: 'created_by', type: 'varchar', length: 255, nullable: true })
  createdBy?: string;

  /** 'agent' when the AI agent or an API key saved it (migration 1857); set from the caller, never the request. */
  @Column({ name: 'author_kind', type: 'varchar', length: 16, default: 'user' })
  authorKind!: 'user' | 'agent';

  @Column({ type: 'varchar', length: 255, nullable: true, name: 'updated_by' })
  updatedBy?: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  // Relationships
  @ManyToOne(() => ApplicationDashboard, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'application_dashboard_id' })
  applicationDashboard?: ApplicationDashboard;

  @ManyToOne(() => MetricsSource, { nullable: true })
  @JoinColumn({ name: 'metrics_source_id' })
  metricsSource?: MetricsSource;
}