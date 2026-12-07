import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn } from 'typeorm';
import { stripTrailingSlashTransformer } from '../utils/url-column.transformer';
import { encryptedColumnTransformer } from '../utils/encrypted-column.transformer';

@Entity('pyroscope_instances')
export class PyroscopeInstance {
  // Phase 5a audit: identity + connection config. Excludes ownership/timestamps
  // and the `id` PK. `password` is an encrypted credential and NEVER auditable.
  static auditableFields = [
    'label',
    'pyroscopeUrl',
    'backendUrl',
    'pyroscopeStandAlone',
    'useProxy',
    'username',
  ] as const;

  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 255 })
  label!: string;

  @Column({ type: 'text', name: 'pyroscope_url', transformer: stripTrailingSlashTransformer })
  pyroscopeUrl!: string;

  @Column({ type: 'text', name: 'backend_url', nullable: true, transformer: stripTrailingSlashTransformer })
  backendUrl?: string;

  @Column({ type: 'boolean', default: false, name: 'pyroscope_stand_alone' })
  pyroscopeStandAlone!: boolean;

  @Column({ type: 'boolean', name: 'use_proxy', default: false })
  useProxy!: boolean;

  /**
   * Optional basic auth for the server-side calls (flame graph analysis, MCP tools, Test Connection),
   * e.g. Grafana Cloud Pyroscope. Sent only when both are set. Migration 1847.
   */
  @Column({ type: 'varchar', length: 255, nullable: true })
  username?: string | null;

  /** Encrypted at rest; the API never returns it. */
  @Column({ type: 'text', nullable: true, transformer: encryptedColumnTransformer })
  password?: string | null;

  // Ownership tracking (RBAC Phase 2)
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
