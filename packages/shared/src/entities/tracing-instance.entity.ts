import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn } from 'typeorm';
import { TracingUI } from './tracing-ui.enum';
import { stripTrailingSlashTransformer } from '../utils/url-column.transformer';
import { encryptedColumnTransformer } from '../utils/encrypted-column.transformer';

@Entity('tracing_instances')
export class TracingInstance {
  // Phase 5a audit: identity + connection config. Excludes ownership/timestamps
  // and the `id` PK. `apiKey` and `password` are encrypted credentials and NEVER auditable.
  static auditableFields = [
    'label',
    'tracingUrl',
    'tracingApiUrl',
    'username',
    'tracingUi',
    'tracingIframeAllowed',
    'useProxy',
    'tempoDatasourceUid',
  ] as const;

  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 255, unique: true })
  label!: string;

  @Column({ type: 'text', name: 'tracing_url', transformer: stripTrailingSlashTransformer })
  tracingUrl!: string;

  @Column({ type: 'text', name: 'tracing_api_url', nullable: true, transformer: stripTrailingSlashTransformer })
  tracingApiUrl?: string;

  @Column({
    type: 'enum',
    enum: TracingUI,
    name: 'tracing_ui',
  })
  tracingUi!: TracingUI;

  @Column({ type: 'boolean', default: false, name: 'tracing_iframe_allowed' })
  tracingIframeAllowed!: boolean;

  @Column({ type: 'boolean', name: 'use_proxy', default: false })
  useProxy!: boolean;

  // The Grafana datasource UID of this Tempo, as Grafana's Explore URL names it
  // (`datasource.uid`). Needed to open a single trace from a point on the summary or diff graph:
  // the tracing URL names a dashboard, and nothing else in the row names the datasource.
  @Column({ type: 'varchar', length: 255, nullable: true, name: 'tempo_datasource_uid' })
  tempoDatasourceUid?: string | null;

  // Credentials for the Tempo API (tracingApiUrl), sent through grafanaAuthHeader: a Tempo
  // reached through Grafana's datasource proxy needs a Grafana token or login, a Tempo behind
  // a gateway usually basic auth. The API key wins when both are set.
  //
  // `select: false` on the credentials is load-bearing: TracingService eager-loads its
  // instance and GET /tracing-services returns those entities as they are, so a plain
  // column would ship the DECRYPTED secret (and the login name) to every org member. Read them with an explicit
  // addSelect (TempoService.getTracingInstance, TracingInstancesService).
  @Column({ type: 'text', nullable: true, name: 'api_key', select: false, transformer: encryptedColumnTransformer })
  apiKey?: string;

  @Column({ type: 'varchar', length: 255, nullable: true, select: false })
  username?: string;

  @Column({ type: 'text', nullable: true, select: false, transformer: encryptedColumnTransformer })
  password?: string;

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
