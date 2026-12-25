import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { CommentMention } from '@perfana/shared/constants/comment-cards';
import { fetchUserInfoMap } from '../../common/utils/user-enrichment';
import { KeycloakAdminService } from '../auth/keycloak-admin.service';

const NAME_TTL_MS = 10 * 60_000;

/** Who may see a run: its system's organization, and the system's team when that restricts access. */
export interface MentionScope {
  organizationId: string;
  sutTeamId: string | null;
}

@Injectable()
export class MentionsService {
  private readonly logger = new Logger(MentionsService.name);
  private readonly names = new Map<string, { name: string; at: number }>();

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly keycloakAdmin: KeycloakAdminService,
  ) {}

  /**
   * The people a comment on a run may mention: those who can open it, by the same rule as
   * `CommentsService.resolveRun`. The caller must have passed that check. Someone Keycloak does not
   * know, or has disabled, is left out. A global admin who is not a member is not listed either.
   */
  async people(scope: MentionScope): Promise<CommentMention[]> {
    // Not the request's manager: under RLS a member may not be able to read other memberships.
    const rows: { user_id: string }[] = await this.dataSource.query(
      `SELECT om.user_id
         FROM organization_members om
         LEFT JOIN teams t ON t.id = $2::uuid
        WHERE om.organization_id = $1
          AND om.user_id NOT LIKE 'api-key:%'
          AND (t.restrict_to_team_members IS NOT TRUE
               OR EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = t.id AND tm.user_id = om.user_id))`,
      [scope.organizationId, scope.sutTeamId],
    );
    const ids = rows.map((r) => r.user_id);
    const fresh = Date.now() - NAME_TTL_MS;
    const missing = ids.filter((id) => (this.names.get(id)?.at ?? 0) < fresh);
    if (missing.length > 0) {
      for (const [id, info] of await fetchUserInfoMap(missing, this.keycloakAdmin, this.logger)) {
        // A failed lookup comes back disabled too; it is not kept, so the next call retries it.
        if (info.enabled) this.names.set(id, { name: info.displayName, at: Date.now() });
        else this.names.delete(id);
      }
    }
    return ids
      .flatMap((id) => {
        const known = this.names.get(id);
        return known ? [{ id, name: known.name }] : [];
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** The requested ids as mentions; a 400 when one of them cannot see the run. */
  async resolve(ids: string[] | undefined, scope: MentionScope): Promise<CommentMention[]> {
    if (!ids?.length) return [];
    const people = new Map((await this.people(scope)).map((p) => [p.id, p]));
    return [...new Set(ids)].map((id) => {
      const person = people.get(id);
      if (!person) throw new BadRequestException('A mentioned person was not found or cannot see this test run');
      return person;
    });
  }
}

/** The mentions whose `@name` is in the text, once each: removing the name removes the mention. */
export function mentionsInBody(body: string, mentions: CommentMention[]): CommentMention[] {
  const byId = new Map(mentions.map((m) => [m.id, m]));
  return [...byId.values()].filter((m) => body.includes(`@${m.name}`));
}
