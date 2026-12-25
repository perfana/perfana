import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, ManyToOne, OneToMany, JoinColumn, Index } from 'typeorm';
import { Team } from './team.entity';
import { TestRun } from './test-run.entity';
import { PyroscopeInstance } from './pyroscope-instance.entity';

@Entity('systems_under_test')
@Index('idx_systems_under_test_name', ['name'])
@Index('idx_systems_under_test_team_id', ['team_id'])
@Index('idx_systems_under_test_organization_id', ['organization_id'])
@Index('idx_systems_under_test_created_by', ['created_by'])
export class SystemUnderTest {
  // Phase 5a — destructive-only audit scope per the PR15 brainstorm: we only
  // surface CREATE/DELETE rows and the rename signal on UPDATE. The single
  // `name` field is the rename detector; routine description / tracing /
  // pyroscope edits produce an empty diff and AuditService.dispatch drops
  // them. Ownership / org / team and timestamps are emitted via dedicated
  // columns on the audit row.
  static auditableFields = ['name'] as const;

  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', nullable: true })
  team_id?: string;

  @Column({ type: 'uuid' })
  organization_id!: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  created_by?: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  updated_by?: string;

  @Column({ type: 'varchar', length: 255 })
  name!: string;

  @Column({ type: 'text' })
  description!: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  tracing_service?: string;

  @Column({ type: 'uuid', nullable: true, name: 'pyroscope_instance_id' })
  pyroscope_instance_id?: string;

  @Column({ type: 'jsonb', nullable: true, default: '[]', name: 'pyroscope_configurations' })
  pyroscope_configurations?: Array<{ application: string; profiler: string }>;

  /**
   * Confluence connection id -> page path ("Performance / MyApp") that this system's reports are
   * published under, below the connection's own parent page. Missing key = the connection's parent.
   */
  @Column({ type: 'jsonb', default: () => "'{}'::jsonb", name: 'confluence_parent_pages' })
  confluence_parent_pages!: Record<string, string>;

  /** Confluence connection id -> space key for this system's reports. Missing key = the connection's space. Migration 1868. */
  @Column({ type: 'jsonb', default: () => "'{}'::jsonb", name: 'confluence_space_keys' })
  confluence_space_keys!: Record<string, string>;

  /** Jira connection id -> project key for this system's test runs. Missing key = the connection's project. Migration 1868. */
  @Column({ type: 'jsonb', default: () => "'{}'::jsonb", name: 'jira_project_keys' })
  jira_project_keys!: Record<string, string>;

  /**
   * Background-deletion state, mirroring `test_runs.deletion_status` and
   * `application_dashboards.deletion_status`: NULL when idle, `queued` before the job is
   * enqueued, `deleting` while a worker holds it, `failed` once retries are exhausted. The
   * cascade is far too long to run inside an HTTP request — see
   * 1818000000000-AddSystemUnderTestDeletionStatus.
   */
  @Column({ type: 'varchar', length: 20, nullable: true })
  deletion_status?: 'queued' | 'deleting' | 'failed' | null;

  /** Splunk field holding the log level for this system's events; NULL = the connection's (migration 1854). */
  @Column({ type: 'varchar', length: 100, nullable: true })
  splunk_level_field?: string | null;

  /** Splunk field naming the application in this system's events; NULL = the connection's (migration 1854). */
  @Column({ type: 'varchar', length: 100, nullable: true })
  splunk_service_field?: string | null;

  /**
   * Alert labels, beside the defaults, that may name the system under test: this one, or one its
   * runs list under `additionalSutMonitoring`. Migration 1864.
   */
  @Column('text', { array: true, nullable: true })
  alert_system_labels?: string[] | null;

  /** The same for the test environment. */
  @Column('text', { array: true, nullable: true })
  alert_environment_labels?: string[] | null;

  @CreateDateColumn()
  created_at!: Date;

  @UpdateDateColumn()
  updated_at!: Date;

  @ManyToOne(() => Team, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'team_id' })
  team?: Team;

  @ManyToOne(() => PyroscopeInstance)
  @JoinColumn({ name: 'pyroscope_instance_id' })
  pyroscopeInstance?: PyroscopeInstance;

  @OneToMany(() => TestRun, testRun => testRun.systemUnderTest)
  testRuns?: TestRun[];
}