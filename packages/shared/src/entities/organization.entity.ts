import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, OneToMany } from 'typeorm';
import { Team } from './team.entity';

@Entity('organizations')
export class Organization {
  // Phase 5a audit logging — Organization itself has no `organization_id`
  // column (it IS the organization), so the audit row's organization scope
  // is set via `organizationIdOverride` at the call site.
  static auditableFields = ['name', 'description', 'report_language', 'agent_provider', 'agent_model', 'agent_base_url', 'alert_system_labels', 'alert_environment_labels'] as const;

  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 255 })
  name!: string;

  @Column({ type: 'text', nullable: true })
  description?: string;

  /** Default language of generated reports ('en' | 'nl'); a report may override it. Migration 1851. */
  @Column({ type: 'varchar', length: 8, default: 'en' })
  report_language!: string;

  /** AI agent provider; NULL uses the deployment default. Migration 1856. */
  @Column({ type: 'varchar', length: 32, nullable: true })
  agent_provider?: string | null;

  @Column({ type: 'varchar', length: 200, nullable: true })
  agent_model?: string | null;

  /** Endpoint for an OpenAI-compatible provider (Ollama, LM Studio, vLLM). */
  @Column({ type: 'varchar', length: 500, nullable: true })
  agent_base_url?: string | null;

  /** Provider key or Claude OAuth token, encrypted with ENCRYPTION_KEY. Never selected by default. */
  @Column({ type: 'text', nullable: true, select: false })
  agent_api_key?: string | null;

  /**
   * Alert labels naming the system under test, in order: the first one an alert carries wins.
   * NULL uses the defaults (`alert-labels.ts` in the API's alerts module). Migration 1864.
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

  @OneToMany(() => Team, team => team.organization)
  teams!: Team[];
}