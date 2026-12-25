import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn } from 'typeorm';
import { encryptedColumnTransformer } from '../utils/encrypted-column.transformer';
import { stripTrailingSlashTransformer } from '../utils/url-column.transformer';

export type JiraDeployment = 'cloud' | 'datacenter';

/**
 * A Jira that issues can be created in from a test run (migration 1866). The account behind the
 * token is shared by the organization and becomes the reporter of every issue.
 *
 * Data Center: personal access token (Bearer). Cloud: account email + API token (Basic) on the site
 * URL, or a service account's scoped token, which only works through Atlassian's API gateway and
 * therefore needs `cloudId`.
 */
@Entity('jira_configs')
export class JiraConfig {
  static auditableFields = ['label', 'baseUrl', 'deployment', 'cloudId', 'username', 'projectKey', 'issueType', 'useProxy'] as const;

  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 255 })
  label!: string;

  /** What people open in the browser. Cloud: https://<site>.atlassian.net. Data Center: incl. any context path. */
  @Column({ name: 'base_url', type: 'varchar', length: 500, transformer: stripTrailingSlashTransformer })
  baseUrl!: string;

  @Column({ type: 'varchar', length: 20, default: 'cloud' })
  deployment!: JiraDeployment;

  /** Cloud with a scoped token: the site's id, which routes requests through api.atlassian.com. */
  @Column({ name: 'cloud_id', type: 'varchar', length: 64, nullable: true })
  cloudId?: string | null;

  /** Atlassian account email (Cloud only); optional with a `cloudId`. */
  @Column({ type: 'varchar', length: 255, nullable: true })
  username?: string | null;

  /** Cloud API token, or Data Center personal access token. */
  @Column({ name: 'api_token', type: 'text', transformer: encryptedColumnTransformer })
  apiToken!: string;

  /** Default project and issue type; the dialog may pick others. */
  @Column({ name: 'project_key', type: 'varchar', length: 255 })
  projectKey!: string;

  @Column({ name: 'issue_type', type: 'varchar', length: 255 })
  issueType!: string;

  @Column({ name: 'use_proxy', type: 'boolean', default: false })
  useProxy!: boolean;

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
