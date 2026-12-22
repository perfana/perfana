/**
 * Alert labels that always may name a system under test and its environment. A system can add
 * others (`systems_under_test.alert_system_labels` / `alert_environment_labels`, migration 1864).
 */
export const DEFAULT_ALERT_LABELS = {
  system: ['system_under_test', 'systemUnderTest'],
  environment: ['test_environment', 'testEnvironment'],
};
