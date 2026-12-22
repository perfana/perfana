import { Organization } from '../../entities';

/** The labels an alert is matched on when its organization configures none. */
export const DEFAULT_SYSTEM_LABELS = ['system_under_test', 'systemUnderTest'];
export const DEFAULT_ENVIRONMENT_LABELS = ['test_environment', 'testEnvironment'];

export interface AlertLabelNames {
  system: string[];
  environment: string[];
}

/** A configured list replaces the defaults; NULL and [] mean the defaults. */
export function alertLabelNames(
  org?: Pick<Organization, 'alert_system_labels' | 'alert_environment_labels'> | null,
): AlertLabelNames {
  return {
    system: org?.alert_system_labels?.length ? org.alert_system_labels : DEFAULT_SYSTEM_LABELS,
    environment: org?.alert_environment_labels?.length ? org.alert_environment_labels : DEFAULT_ENVIRONMENT_LABELS,
  };
}

/** The system and environment an alert names, or null when it carries no label for either one. */
export function readAlertTarget(
  tags: Record<string, string>,
  names: AlertLabelNames,
): { systemUnderTest: string; testEnvironment: string } | null {
  const first = (keys: string[]) => keys.map((k) => tags[k]).find(Boolean);
  const systemUnderTest = first(names.system);
  const testEnvironment = first(names.environment);
  return systemUnderTest && testEnvironment ? { systemUnderTest, testEnvironment } : null;
}
