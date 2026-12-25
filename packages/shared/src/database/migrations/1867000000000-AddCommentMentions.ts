import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `test_run_comments.mentions`: the people a comment names with `@`, as `[{ "id", "name" }]`. The
 * id is the Keycloak user id the unread-mention count matches on; the name is what the text says,
 * kept so the client can highlight it without a lookup (like `author_name`).
 *
 * A constant default makes this catalog-only. **Numbered above 1791** (root CLAUDE.md #64): no
 * SAVEPOINT, no COMMIT, idempotent, lock wait bounded.
 */
export class AddCommentMentions1867000000000 implements MigrationInterface {
  name = 'AddCommentMentions1867000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`SET LOCAL lock_timeout = '10s'`);
    await queryRunner.query(`
      ALTER TABLE public.test_run_comments
        ADD COLUMN IF NOT EXISTS mentions jsonb NOT NULL DEFAULT '[]'::jsonb
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE public.test_run_comments DROP COLUMN IF EXISTS mentions`);
  }
}
