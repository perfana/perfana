import { registerAs } from '@nestjs/config';

export default registerAs('grafanaSync', () => ({
  // Sync settings
  syncInterval: parseInt(process.env.GRAFANA_SYNC_INTERVAL, 10) || 30000,
  propagateTemplateUpdates: process.env.GRAFANA_PROPAGATE_TEMPLATE_UPDATES === 'true',

  // Sanity checker settings
  sanityChecker: {
    testRun: {
      enabled: process.env.TESTRUN_SANITY_CHECKER_ENABLED === 'true',
      delayMinutes: parseInt(process.env.TESTRUN_SANITY_CHECKER_DELAY_MINUTES, 10) || 10,
    },
    general: {
      enabled: process.env.SANITY_CHECKER_ENABLED === 'true',
    },
  },

  // Application settings
  port: parseInt(process.env.PORT, 10) || 3002,
}));
