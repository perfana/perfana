import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, ManyToOne, JoinColumn } from 'typeorm';
import type { EsMatcher } from '../services/elasticsearch/client';
import { ElasticsearchConfig } from './elasticsearch-config.entity';

/**
 * Elasticsearch documents (a set of field matchers) mapped to a system under test at a level, the
 * twin of the Loki stream mappings. A run uses every mapping matching its scope: level 'sut',
 * 'environment' (workload NULL) and 'workload'. Panels reach them through `$entities`.
 */
@Entity('elasticsearch_mappings')
export class ElasticsearchMapping {
  static auditableFields = ['elasticsearchConfigId', 'systemUnderTestId', 'testEnvironment', 'workload', 'level', 'filter', 'labels'] as const;

  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'elasticsearch_config_id', type: 'uuid' })
  elasticsearchConfigId!: string;

  @Column({ name: 'system_under_test_id', type: 'uuid' })
  systemUnderTestId!: string;

  @Column({ name: 'test_environment', type: 'varchar', length: 255, nullable: true })
  testEnvironment?: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  workload?: string | null;

  @Column({ type: 'varchar', length: 50 })
  level!: 'sut' | 'environment' | 'workload';

  @Column({ type: 'jsonb' })
  matchers!: EsMatcher[];

  /** `buildFilterQuery(matchers)` (Lucene), stored for uniqueness and display. */
  @Column({ type: 'varchar', length: 4000 })
  filter!: string;

  /** Perfana tags a query can target with `$entities[tag]`; not Elasticsearch fields. */
  @Column({ type: 'text', array: true, default: () => "'{}'" })
  labels!: string[];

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

  @ManyToOne(() => ElasticsearchConfig, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'elasticsearch_config_id' })
  elasticsearchConfig?: ElasticsearchConfig;
}
