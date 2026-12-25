import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/**
 * An organization's instructions for the in-app AI agent ("Ask Perfana"). Migration 1865.
 *
 * Two kinds of row: with `builtinKey` set, the organization's own version of a built-in skill,
 * which replaces it in every chat; without it, an extra skill the agent loads when its description
 * fits the question. Deleting a built-in row restores the text Perfana ships.
 */
@Entity('agent_skills')
export class AgentSkill {
  static auditableFields = ['name', 'description', 'content', 'enabled'] as const;

  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 80 })
  name!: string;

  /** When to use the skill: all the agent sees of it until it loads the content. */
  @Column({ type: 'varchar', length: 500, default: '' })
  description!: string;

  @Column({ type: 'text' })
  content!: string;

  @Column({ type: 'boolean', default: true })
  enabled!: boolean;

  @Column({ name: 'builtin_key', type: 'varchar', length: 64, nullable: true })
  builtinKey?: string | null;

  /** SHA-256 of the built-in text this version was saved against, to tell when Perfana's own has changed since. */
  @Column({ name: 'builtin_hash', type: 'varchar', length: 64, nullable: true })
  builtinHash?: string | null;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ name: 'team_id', type: 'uuid', nullable: true })
  teamId?: string;

  @Column({ name: 'created_by', type: 'varchar', length: 255, nullable: true })
  createdBy?: string;

  @Column({ name: 'updated_by', type: 'varchar', length: 255, nullable: true })
  updatedBy?: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
