import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, ManyToOne, JoinColumn, OneToMany, Index } from 'typeorm';
import { SystemUnderTest } from './system-under-test.entity';
import { TestRunConfiguration } from './test-run-configuration.entity';
import {
  TestRunStatus,
  ConsolidatedResult,
  AdaptConfig,
  TestRunVariables,
  DeepLinksCollection,
  AdditionalSutMonitoring
} from '../types';

@Entity('test_runs')
@Index('idx_test_runs_test_run_id', ['testRunId'])
@Index('idx_test_runs_system_under_test_id', ['systemUnderTestId'])
@Index('idx_test_runs_test_environment', ['testEnvironment'])
@Index('idx_test_runs_workload', ['workload'])
@Index('idx_test_runs_completed', ['completed'])
@Index('idx_test_runs_is_stale', ['isStale'])
@Index('idx_test_runs_completed_updated', ['completed', 'updatedAt'])
@Index('idx_test_runs_created_at', ['createdAt'])
@Index('idx_test_runs_system_env_workload', ['systemUnderTestId', 'testEnvironment', 'workload'])
@Index('idx_test_runs_system_env_workload_created', ['systemUnderTestId', 'testEnvironment', 'workload', 'createdAt'])
// Serves the "run immediately before this one" lookup a report's previous-run baseline needs:
// same system/environment/workload, ordered by start_time. The _created index above cannot
// serve it — created_at is ingest order, not run order — so without this Postgres sorts every
// matching run to take one row.
@Index('idx_test_runs_system_env_workload_start', ['systemUnderTestId', 'testEnvironment', 'workload', 'startTime'])
export class TestRun {
  // Phase 5a audit logging — user-mutable fields across the 8 mutation
  // handlers. Skips: identity / immutable axes (id, systemUnderTestId,
  // testEnvironment, workload), timestamps (startTime / endTime / createdAt
  // / updatedAt — bumped on every save, write-amplification noise),
  // ownership tracking (organizationId / teamId / createdBy / updatedBy —
  // implicit context, not user-meaningful diffs), and system-derived
  // fields (status, isStale / staleDetectedAt, valid / reasonsNotValid,
  // dataWarnings, deepLinks, deletionStatus). The TestRun entity's
  // `organization_id` column is mapped to property `organizationId` (camel
  // case), so `AuditService.dispatch` cannot read `ref.organization_id`
  // directly — every call site passes `organizationIdOverride:
  // testRun.organizationId`.
  static auditableFields = [
    'testRunId',
    'applicationRelease',
    'annotations',
    'tags',
    'abort',
    'abortMessage',
    'completed',
    'ciBuildResultsUrl',
    'adaptConfig',
    'consolidatedResult',
    'analysisStartOffset',
    'analysisEndOffset',
    'duration',
    'plannedDuration',
    'variables',
    'additionalSutMonitoring',
    'expires',
    'expired',
  ] as const;

  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'system_under_test_id', type: 'uuid' })
  systemUnderTestId!: string;

  @Column({ name: 'test_environment', type: 'varchar', length: 255 })
  testEnvironment!: string;

  @Column({ type: 'varchar', length: 255 })
  workload!: string;

  @Column({ name: 'test_run_id', type: 'varchar', length: 255, unique: true })
  testRunId!: string;

  @Column({ name: 'start_time', type: 'timestamp with time zone', nullable: true })
  startTime?: Date;

  @Column({ name: 'end_time', type: 'timestamp with time zone', nullable: true })
  endTime?: Date;

  @Column({ type: 'integer', nullable: true })
  duration?: number;

  @Column({ name: 'planned_duration', type: 'integer', nullable: true })
  plannedDuration?: number;

  @Column({ name: 'ramp_up', type: 'integer', nullable: true })
  analysisStartOffset?: number;

  @Column({ name: 'ramp_down', type: 'integer', nullable: true })
  analysisEndOffset?: number;

  @Column({ type: 'boolean', nullable: true, default: false })
  completed?: boolean;

  @Column({ type: 'boolean', nullable: true, default: false })
  abort?: boolean;

  @Column({ name: 'abort_message', type: 'text', nullable: true })
  abortMessage?: string;

  @Column({ name: 'is_stale', type: 'boolean', nullable: true, default: false })
  isStale?: boolean;

  @Column({ name: 'stale_detected_at', type: 'timestamp with time zone', nullable: true })
  staleDetectedAt?: Date;

  @Column('jsonb', { nullable: true })
  status?: TestRunStatus;

  @Column('jsonb', { name: 'consolidated_result', nullable: true })
  consolidatedResult?: ConsolidatedResult;

  @Column('text', { array: true, nullable: true })
  annotations?: string[];

  @Column('text', { array: true, nullable: true })
  tags?: string[];

  @Column({ name: 'application_release', type: 'varchar', length: 255, nullable: true })
  applicationRelease?: string;

  @Column({ name: 'ci_build_results_url', type: 'varchar', length: 255, nullable: true })
  ciBuildResultsUrl?: string;

  @Column({ name: 'expires', type: 'timestamp with time zone', nullable: true })
  expires?: Date;

  @Column({ type: 'boolean', nullable: true, default: false })
  expired?: boolean;

  @Column({ type: 'boolean', nullable: true, default: true })
  valid?: boolean;

  @Column('text', { array: true, name: 'reasons_not_valid', nullable: true })
  reasonsNotValid?: string[] | null;

  @Column('text', { array: true, name: 'data_warnings', nullable: true })
  dataWarnings?: string[] | null;

  @Column('jsonb', { name: 'adapt_config', nullable: true })
  adaptConfig?: AdaptConfig;

  @Column('jsonb', { nullable: true })
  variables?: TestRunVariables;

  /** Migration 1837. Read by grafana-sync's auto-config; see AdditionalSutMonitoring. */
  @Column('jsonb', { name: 'additional_sut_monitoring', nullable: true })
  additionalSutMonitoring?: AdditionalSutMonitoring[] | null;

  /**
   * Migration 1853. A manual run is held from stale detection until grafana-sync's auto-config pass
   * has processed it; see TestRunsStaleDetectionService.
   */
  @Column({ name: 'auto_config_pending', type: 'boolean', default: false })
  autoConfigPending!: boolean;

  @Column('jsonb', { name: 'deep_links', nullable: true })
  deepLinks?: DeepLinksCollection;

  @Column({ name: 'deletion_status', type: 'varchar', length: 20, nullable: true, default: null })
  deletionStatus?: string | null;

  // Set by the worker's DataRetentionManager before it drops this run's raw chunks
  // (migration 1844). NULL = intact. Pipelines that rebuild a summary from raw data skip a marked run.
  @Column({ name: 'samples_purged_at', type: 'timestamp with time zone', nullable: true, default: null })
  samplesPurgedAt?: Date | null;

  @Column({ name: 'metrics_purged_at', type: 'timestamp with time zone', nullable: true, default: null })
  metricsPurgedAt?: Date | null;

  // Ownership tracking (added for multi-tenant support)
  @Column({ type: 'uuid', nullable: true, name: 'organization_id' })
  organizationId?: string;

  @Column({ type: 'uuid', nullable: true, name: 'team_id' })
  teamId?: string;

  @Column({ type: 'varchar', length: 255, nullable: true, name: 'created_by' })
  createdBy?: string;

  @Column({ type: 'varchar', length: 255, nullable: true, name: 'updated_by' })
  updatedBy?: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp with time zone', default: () => 'now()' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp with time zone', default: () => 'now()' })
  updatedAt!: Date;

  // Relationships
  @ManyToOne(() => SystemUnderTest)
  @JoinColumn({ name: 'system_under_test_id' })
  systemUnderTest?: SystemUnderTest;

  @OneToMany(() => TestRunConfiguration, config => config.testRun)
  configurations!: TestRunConfiguration[];
}