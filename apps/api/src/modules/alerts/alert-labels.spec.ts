import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateSystemUnderTestDto } from '../systems-under-test/dto';
import { alertNames } from './alert-labels';

describe('alertNames', () => {
  const mapped = { alert_system_labels: ['job', 'app'], alert_environment_labels: ['namespace'] };

  it('reads the default labels, also when a system adds its own', () => {
    for (const labels of [{}, { alert_system_labels: null, alert_environment_labels: [] }, mapped]) {
      expect(alertNames({ system_under_test: 'shop', testEnvironment: 'acc' }, labels, 'shop', 'acc')).toBe(true);
    }
    expect(alertNames({ job: 'shop', namespace: 'acc' }, {}, 'shop', 'acc')).toBe(false);
  });

  it('takes the name from any of the possible labels', () => {
    expect(alertNames({ job: 'shop', namespace: 'acc' }, mapped, 'shop', 'acc')).toBe(true);
    expect(alertNames({ job: 'exporter', app: 'shop', test_environment: 'acc' }, mapped, 'shop', 'acc')).toBe(true);
  });

  it('needs both the system and the environment', () => {
    expect(alertNames({ job: 'shop' }, mapped, 'shop', 'acc')).toBe(false);
    expect(alertNames({ job: 'shop', namespace: 'prod' }, mapped, 'shop', 'acc')).toBe(false);
  });
});

describe('UpdateSystemUnderTestDto alert labels', () => {
  it.each([[null, 0], [[], 0], [['job'], 0], [['a b'], 1], [[''], 1], ['job', 1]])('%j gives %i errors', async (value, count) => {
    expect(await validate(plainToInstance(UpdateSystemUnderTestDto, { alert_system_labels: value }))).toHaveLength(count);
  });
});
