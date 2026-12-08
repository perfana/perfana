import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn } from 'typeorm';

/**
 * A run's top log patterns, snapshotted at analysis. Elasticsearch has no patterns API, so
 * `source` is always 'sampled' (error and warning lines clustered by shape, counts over the sample
 * only); the column is kept so the card reads both integrations alike. Written by the worker only.
 */
@Entity('elasticsearch_run_patterns')
export class ElasticsearchRunPattern {
  static auditableFields = [] as const;

  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'test_run_id', type: 'varchar', length: 255 })
  testRunId!: string;

  @Column({ name: 'system_under_test_id', type: 'uuid' })
  systemUnderTestId!: string;

  @Column({ name: 'elasticsearch_config_id', type: 'uuid', nullable: true })
  elasticsearchConfigId?: string | null;

  @Column({ type: 'text' })
  pattern!: string;

  @Column({ name: 'pattern_key', type: 'text' })
  patternKey!: string;

  @Column({ type: 'varchar', length: 50, nullable: true })
  level?: string | null;

  @Column({ type: 'bigint' })
  count!: string;

  @Column({ name: 'first_seen', type: 'timestamptz', nullable: true })
  firstSeen?: Date | null;

  @Column({ name: 'last_seen', type: 'timestamptz', nullable: true })
  lastSeen?: Date | null;

  @Column({ type: 'varchar', length: 20, default: 'sampled' })
  source!: 'patterns' | 'sampled';

  /** The application (service field value) this row belongs to; NULL = over all mapped streams. */
  @Column({ type: 'varchar', length: 255, nullable: true })
  service?: string | null;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', nullable: true, name: 'team_id' })
  teamId?: string;

  @Column({ type: 'varchar', length: 255, nullable: true, name: 'created_by' })
  createdBy?: string;

  @Column({ type: 'varchar', length: 255, nullable: true, name: 'updated_by' })
  updatedBy?: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}

/** The newest error and warning lines of a run, snapshotted at analysis. Written by the worker only. */
@Entity('elasticsearch_run_samples')
export class ElasticsearchRunSample {
  static auditableFields = [] as const;

  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'test_run_id', type: 'varchar', length: 255 })
  testRunId!: string;

  @Column({ name: 'system_under_test_id', type: 'uuid' })
  systemUnderTestId!: string;

  @Column({ name: 'elasticsearch_config_id', type: 'uuid', nullable: true })
  elasticsearchConfigId?: string | null;

  @Column({ type: 'timestamptz' })
  time!: Date;

  @Column({ type: 'varchar', length: 50, nullable: true })
  level?: string | null;

  @Column({ type: 'text' })
  line!: string;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  labels!: Record<string, string>;

  /** The application this line was sampled for; NULL = sampled over all mapped streams. */
  @Column({ type: 'varchar', length: 255, nullable: true })
  service?: string | null;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', nullable: true, name: 'team_id' })
  teamId?: string;

  @Column({ type: 'varchar', length: 255, nullable: true, name: 'created_by' })
  createdBy?: string;

  @Column({ type: 'varchar', length: 255, nullable: true, name: 'updated_by' })
  updatedBy?: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}

/** Lines, error lines and warning lines per application in a run, snapshotted at analysis. */
@Entity('elasticsearch_run_services')
export class ElasticsearchRunService {
  static auditableFields = [] as const;

  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'test_run_id', type: 'varchar', length: 255 })
  testRunId!: string;

  @Column({ name: 'system_under_test_id', type: 'uuid' })
  systemUnderTestId!: string;

  @Column({ name: 'elasticsearch_config_id', type: 'uuid', nullable: true })
  elasticsearchConfigId?: string | null;

  @Column({ type: 'varchar', length: 255 })
  service!: string;

  @Column({ name: 'total_lines', type: 'bigint' })
  totalLines!: string;

  @Column({ name: 'error_lines', type: 'bigint' })
  errorLines!: string;

  @Column({ name: 'warn_lines', type: 'bigint' })
  warnLines!: string;

  /** Lines per log level (`{"info": 4525}`). */
  @Column({ name: 'level_lines', type: 'jsonb', nullable: true })
  levelLines?: Record<string, number> | null;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', nullable: true, name: 'team_id' })
  teamId?: string;

  @Column({ type: 'varchar', length: 255, nullable: true, name: 'created_by' })
  createdBy?: string;

  @Column({ type: 'varchar', length: 255, nullable: true, name: 'updated_by' })
  updatedBy?: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
