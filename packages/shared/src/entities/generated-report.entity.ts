import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
  Generated,
} from 'typeorm';
import { TestRun } from './test-run.entity';
import { ReportTemplate, ReportSectionConfig, ReportStyling } from './report-template.entity';

/**
 * What a report was generated from: enough to diff two versions and to reopen the builder on
 * exactly that configuration, independent of the template since edited. Migration 1858.
 */
export interface ReportConfigurationSnapshot {
  sections: ReportSectionConfig[];
  styling?: ReportStyling;
  language?: string | null;
}

/**
 * Report generation status values.
 * Status flow: pending → processing → html_complete → (optional) pdf_complete
 */
export type ReportStatus =
  | 'pending'
  | 'processing'
  | 'html_complete'
  | 'pdf_processing'
  | 'pdf_complete'
  | 'failed';

/**
 * Metadata for stored report files (PDF).
 */
export interface ReportFileMetadata {
  /** Original filename */
  filename?: string;
  /** Content hash for integrity verification */
  contentHash?: string;
  /** Generation duration in milliseconds */
  generationDurationMs?: number;
  /** Puppeteer version used for PDF generation */
  puppeteerVersion?: string;
  /** Page count for PDF reports */
  pageCount?: number;
  /** Additional custom metadata */
  [key: string]: unknown;
}

/**
 * GeneratedReport entity matching the existing generated_reports table.
 *
 * Reports are generated from templates and contain HTML content.
 * PDF generation is on-demand via Puppeteer.
 * Reports can be shared publicly via unique share_id UUID.
 */
@Entity('generated_reports')
@Index('idx_generated_reports_test_run_id', ['test_run_id'])
@Index('idx_generated_reports_template_id', ['template_id'])
@Index('idx_generated_reports_share_id', ['share_id'], { unique: true })
@Index('idx_generated_reports_status', ['status'])
@Index('idx_generated_reports_created_at', ['created_at'])
@Index('idx_generated_reports_version_group_id', ['version_group_id'])
export class GeneratedReport {
  // Phase 5a — DELETE-only audit policy: report rows are background-job output
  // (status flow, file storage, retry counters, share telemetry are all
  // bucket-2). Only deletes are user-driven and worth recording. The DELETE
  // diff captures the identifying scope so the audit row stays meaningful even
  // though the entity itself has no organization_id column (org is denormalized
  // via organizationIdOverride from the parent test_run/template at log time).
  // share_id, html_content, pdf_data are deliberately excluded.
  static auditableFields = [
    'name',
    'test_run_id',
    'template_id',
    'status',
  ] as const;

  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid' })
  test_run_id!: string;

  // NULL once the template is deleted. The report keeps its stored HTML and PDF; only
  // regenerating it needs the template. See migration 1821.
  @Column({ type: 'uuid', nullable: true })
  template_id!: string | null;

  @Column({ type: 'varchar', length: 255 })
  name!: string;

  @Column({ type: 'varchar', length: 255 })
  generated_by!: string;

  // Language the report is rendered in ('en' | 'nl'). NULL = the organization's
  // report_language at generation time. Migration 1851.
  @Column({ type: 'varchar', length: 8, nullable: true })
  language!: string | null;

  // ========================================
  // HTML Content Fields
  // ========================================

  @Column({ type: 'text', nullable: true })
  html_content?: string;

  @Column({ type: 'timestamptz', nullable: true })
  html_generated_at?: Date;

  // ========================================
  // Share Fields
  // ========================================

  @Column({ type: 'uuid', unique: true })
  @Generated('uuid')
  share_id!: string;

  @Column({ type: 'boolean', default: false })
  share_enabled!: boolean;

  @Column({ type: 'integer', default: 0 })
  share_view_count!: number;

  @Column({ type: 'timestamptz', nullable: true })
  last_shared_at?: Date;

  // ========================================
  // Confluence (migration 1835): where this report was last published, so a republish updates
  // that page. No FK on the config id; a stale id just means the next publish creates a page.
  // ========================================

  @Column({ type: 'uuid', nullable: true })
  confluence_config_id?: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  confluence_page_id?: string | null;

  @Column({ type: 'varchar', length: 1000, nullable: true })
  confluence_page_url?: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  confluence_published_at?: Date | null;

  // ========================================
  // PDF Storage Fields
  // ========================================

  @Column({ type: 'varchar', length: 1024, nullable: true })
  file_path?: string;

  @Column({ type: 'bytea', nullable: true })
  pdf_data?: Buffer;

  @Column({ type: 'bigint', nullable: true })
  file_size?: number;

  @Column({ type: 'varchar', length: 100, default: 'application/pdf' })
  mime_type!: string;

  // ========================================
  // Versions (migration 1858)
  // ========================================

  // The lineage's first report; NULL on that report itself. Regenerating from the builder adds a row
  // with the same value and version_number + 1.
  @Column({ type: 'uuid', nullable: true })
  version_group_id!: string | null;

  @Column({ type: 'integer', default: 1 })
  version_number!: number;

  // NULL on reports made before migration 1858: they have no configuration to diff or reopen.
  @Column({ type: 'jsonb', nullable: true })
  configuration!: ReportConfigurationSnapshot | null;

  @Column({ type: 'jsonb', nullable: true })
  file_metadata?: ReportFileMetadata;

  // ========================================
  // Status & Error Fields
  // ========================================

  @Column({ type: 'varchar', length: 20, default: 'pending' })
  status!: ReportStatus;

  @Column({ type: 'varchar', length: 100, nullable: true })
  error_code?: string;

  @Column({ type: 'text', nullable: true })
  error_message?: string;

  // ========================================
  // Job Processing Fields
  // ========================================

  @Column({ type: 'varchar', length: 100, nullable: true })
  job_id?: string;

  @Column({ type: 'integer', default: 0 })
  retry_count!: number;

  @Column({ type: 'integer', default: 3 })
  max_retries!: number;

  // ========================================
  // Download Tracking Fields
  // ========================================

  @Column({ type: 'integer', default: 0 })
  download_count!: number;

  @Column({ type: 'timestamptz', nullable: true })
  last_downloaded_at?: Date;

  // ========================================
  // Expiration & Timestamps
  // ========================================

  @Column({ type: 'timestamptz', nullable: true })
  expires_at?: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  started_at?: Date;

  @Column({ type: 'timestamptz', nullable: true })
  completed_at?: Date;

  // ========================================
  // Relationships
  // ========================================

  @ManyToOne(() => TestRun, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'test_run_id' })
  test_run?: TestRun;

  @ManyToOne(() => ReportTemplate, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'template_id' })
  template?: ReportTemplate | null;
}
