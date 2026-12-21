import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `splunk_entity_mappings.event_filter`: optional search terms that narrow a mapped source to some of
 * its events (`objStore IN ("A", "B")`), AND-ed inside that source's `$entities` clause. Every panel
 * and every snapshot section (latest lines, patterns, applications) reads through that clause, so all
 * of them follow it. NULL = every event of the index/sourcetype/host, i.e. what each mapping read
 * before this column.
 *
 * Nullable with no default: catalog-only, and a SUT bundle exported before this migration imports
 * cleanly.
 *
 * **Numbered above 1791** (root CLAUDE.md #64): no SAVEPOINT, safe to repeat, and the ACCESS
 * EXCLUSIVE wait bounded with the previous `lock_timeout` restored on both exit paths (the 1853
 * helper).
 */
const withBoundedLockWait = (label: string, body: string): string => `
  DO $splunk_event_filter$
  DECLARE
    attempt int := 0;
    prev_lock_timeout text := current_setting('lock_timeout');
  BEGIN
    PERFORM set_config('lock_timeout', '3s', true);
    LOOP
      attempt := attempt + 1;
      BEGIN
        ${body}
        PERFORM set_config('lock_timeout', prev_lock_timeout, true);
        RETURN;
      EXCEPTION WHEN lock_not_available THEN
        IF attempt >= 10 THEN
          PERFORM set_config('lock_timeout', prev_lock_timeout, true);
          RAISE EXCEPTION
            'could not ${label}: splunk_entity_mappings stayed locked across % attempts. Find the long-running transaction (pg_stat_activity) and retry the deploy.', attempt;
        END IF;
        PERFORM pg_sleep(3);
      END;
    END LOOP;
  END
  $splunk_event_filter$;
`;

export class AddSplunkMappingEventFilter1855000000000 implements MigrationInterface {
  name = 'AddSplunkMappingEventFilter1855000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(withBoundedLockWait('add the Splunk event filter',
      'ALTER TABLE public.splunk_entity_mappings ADD COLUMN IF NOT EXISTS event_filter text;'));
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(withBoundedLockWait('drop the Splunk event filter',
      'ALTER TABLE public.splunk_entity_mappings DROP COLUMN IF EXISTS event_filter;'));
  }
}
