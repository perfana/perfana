import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, Index } from 'typeorm';

/** A Jira issue created from or linked to a test run (migration 1866). Its status is read from Jira, never stored. */
@Entity('test_run_issues')
@Index('idx_test_run_issues_run', ['testRunId', 'createdAt'])
export class TestRunIssue {
  static auditableFields = ['testRunId', 'storyId', 'jiraConfigId', 'issueKey', 'summary'] as const;

  @PrimaryGeneratedColumn('uuid')
  id!: string;

  /** The run's uuid primary key (`test_runs.id`), not the human `test_run_id`. */
  @Column({ name: 'test_run_id', type: 'uuid' })
  testRunId!: string;

  /** The investigation it was created from, if any. */
  @Column({ name: 'story_id', type: 'uuid', nullable: true })
  storyId!: string | null;

  /** NULL once the connection is deleted: the link stays, its status can no longer be read. */
  @Column({ name: 'jira_config_id', type: 'uuid', nullable: true })
  jiraConfigId!: string | null;

  @Column({ name: 'issue_key', type: 'varchar', length: 255 })
  issueKey!: string;

  @Column({ name: 'issue_url', type: 'varchar', length: 1000 })
  issueUrl!: string;

  @Column({ name: 'summary', type: 'varchar', length: 255 })
  summary!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', nullable: true, name: 'team_id' })
  teamId!: string | null;

  @Column({ type: 'varchar', length: 255, name: 'created_by' })
  createdBy!: string;

  @Column({ type: 'varchar', length: 255, name: 'created_by_name' })
  createdByName!: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp with time zone' })
  createdAt!: Date;
}
