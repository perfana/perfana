import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, ManyToOne, JoinColumn } from 'typeorm';
import { GrafanaInstance } from './grafana-instance.entity';

/**
 * An Elasticsearch datasource on a Grafana instance. Holds no credentials: every query goes through
 * the instance's own (`api_key` or basic auth), to `/api/ds/query`. The index pattern and time field
 * live on the datasource, which Grafana applies; Perfana never reads the datasource config.
 * Spec: docs/reference/Features/Elasticsearch Log Metrics (spec).md.
 */
@Entity('elasticsearch_configs')
export class ElasticsearchConfig {
  static auditableFields = ['label', 'grafanaInstanceId', 'datasourceUid', 'datasourceName', 'levelField', 'serviceField', 'messageField', 'timeField', 'maxConcurrentQueries'] as const;

  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 255 })
  label!: string;

  @Column({ name: 'grafana_instance_id', type: 'uuid' })
  grafanaInstanceId!: string;

  @Column({ name: 'datasource_uid', type: 'varchar', length: 255 })
  datasourceUid!: string;

  @Column({ name: 'datasource_name', type: 'varchar', length: 255, nullable: true })
  datasourceName?: string | null;

  /** The keyword field carrying a document's log level. */
  @Column({ name: 'level_field', type: 'varchar', length: 255, default: 'level' })
  levelField!: string;

  /** The keyword field that names an application, for the card's per-application view. */
  @Column({ name: 'service_field', type: 'varchar', length: 255, default: 'service' })
  serviceField!: string;

  /** The field holding the log line, for sample lines and patterns. */
  @Column({ name: 'message_field', type: 'varchar', length: 255, default: 'message' })
  messageField!: string;

  /** The date field the date histogram buckets on; normally the datasource's own time field. */
  @Column({ name: 'time_field', type: 'varchar', length: 255, default: '@timestamp' })
  timeField!: string;

  @Column({ name: 'max_concurrent_queries', type: 'integer', default: 2 })
  maxConcurrentQueries!: number;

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

  @ManyToOne(() => GrafanaInstance, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'grafana_instance_id' })
  grafanaInstance?: GrafanaInstance;
}
