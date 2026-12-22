import { DEFAULT_ALERT_LABELS } from '@perfana/shared/types';
import type { SystemUnderTest } from '../../entities';

/**
 * Whether the alert names this system and environment: any of the possible labels may hold each
 * value. `labels` are those of the system the run tests; the same lists are used for the run's own
 * system and for the ones it monitors, so one alert can carry several of them with other values.
 */
export function alertNames(
  tags: Record<string, string>,
  labels: Pick<SystemUnderTest, 'alert_system_labels' | 'alert_environment_labels'>,
  systemUnderTest: string,
  testEnvironment: string,
): boolean {
  const holds = (keys: string[], value: string) => keys.some((key) => tags[key] === value);
  return holds([...DEFAULT_ALERT_LABELS.system, ...(labels.alert_system_labels ?? [])], systemUnderTest)
    && holds([...DEFAULT_ALERT_LABELS.environment, ...(labels.alert_environment_labels ?? [])], testEnvironment);
}
