import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { alertLabelNames, readAlertTarget } from './alert-labels';
import { AlertsService } from './alerts.service';
import { UpdateOrganizationDto } from '../organizations/dto/organization.dto';

const mapped = alertLabelNames({ alert_system_labels: ['job', 'app'], alert_environment_labels: ['namespace'] });

describe('alert labels', () => {
  it('reads the default labels when an organization configures none', () => {
    for (const org of [undefined, null, {}, { alert_system_labels: null, alert_environment_labels: [] }]) {
      expect(readAlertTarget({ system_under_test: 'shop', testEnvironment: 'acc' }, alertLabelNames(org)))
        .toEqual({ systemUnderTest: 'shop', testEnvironment: 'acc' });
    }
  });

  it('uses the first configured label the alert carries', () => {
    expect(readAlertTarget({ app: 'b', job: 'a', namespace: 'acc' }, mapped))
      .toEqual({ systemUnderTest: 'a', testEnvironment: 'acc' });
    expect(readAlertTarget({ app: 'b', job: '', namespace: 'acc' }, mapped))
      .toEqual({ systemUnderTest: 'b', testEnvironment: 'acc' });
  });

  it('replaces the defaults, and needs both a system and an environment', () => {
    expect(readAlertTarget({ system_under_test: 'shop', test_environment: 'acc' }, mapped)).toBeNull();
    expect(readAlertTarget({ job: 'shop' }, mapped)).toBeNull();
  });

  it("reads one alert by each organization's own labels", () => {
    const labels = new Map([['org-1', alertLabelNames()], ['org-2', mapped], ['org-3', mapped]]);
    expect(AlertsService.alertTargets(
      { system_under_test: 'shop', test_environment: 'acc', job: 'shop-api', namespace: 'shop-acc' }, labels,
    )).toEqual([
      { systemUnderTest: 'shop', testEnvironment: 'acc', orgIds: ['org-1'] },
      { systemUnderTest: 'shop-api', testEnvironment: 'shop-acc', orgIds: ['org-2', 'org-3'] },
    ]);
  });

  it('accepts null and lists, and refuses blank label names', async () => {
    const errors = (v: unknown) => validate(plainToInstance(UpdateOrganizationDto, { alert_system_labels: v }));
    expect(await errors(null)).toHaveLength(0);
    expect(await errors([])).toHaveLength(0);
    expect(await errors(['job'])).toHaveLength(0);
    expect(await errors(['a b'])).toHaveLength(1);
    expect(await errors([''])).toHaveLength(1);
  });
});
