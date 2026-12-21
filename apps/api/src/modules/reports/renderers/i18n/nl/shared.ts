/** Dutch strings for the shared renderers. Keyed by the exact English text passed to t(). */
export const SHARED: Record<string, string> = {
  // report-style.ts: the five-state status pill (uppercased by CSS) and the warning state
  'OK': 'OK',
  'WARNING': 'WAARSCHUWING',
  'REGRESSION': 'REGRESSIE',
  'IMPROVEMENT': 'VERBETERING',
  'N/A': 'N.V.T.',
  'Section incomplete.': 'Sectie onvolledig.',

  // report-interactivity.ts: the injected table toolbar
  'Filter rows...': 'Rijen filteren...',
  'Filter table rows': 'Tabelrijen filteren',
  '{count} rows': '{count} rijen',
  'showing {shown} of {total}': '{shown} van {total} getoond',

  // chart-tokens.ts / chart-svg.service.ts
  'Series': 'Reeks',
  'Unit': 'Eenheid',
  'Min': 'Min',
  'Mean': 'Gemiddelde',
  'Max': 'Max',
  'No data points available.': 'Geen datapunten beschikbaar.',
  '+{count} more': '+{count} meer',

  // placeholder-renderer.ts
  "Section type '{type}' is not yet implemented.": "Sectietype '{type}' is nog niet geïmplementeerd.",
  'Failed to render section: {error}': 'Sectie kon niet worden weergegeven: {error}',

  // header-renderer.ts
  'Performance Test Report': 'Performancetestrapport',
  'Test Run Summary': 'Samenvatting testrun',
  'System Under Test': 'Systeem onder test',
  'Environment': 'Omgeving',
  'Workload': 'Workload',
  'Test Run ID': 'Testrun-ID',
  'Test Run Date': 'Datum testrun',
  'Start Time': 'Starttijd',
  'Duration': 'Duur',
  'Release': 'Release',
  'SLO Status': 'SLO-status',
  'Anomaly Detection': 'Anomaliedetectie',
  'Annotations': 'Annotaties',
  'No SLO data': 'Geen SLO-gegevens',
  'No anomaly data': 'Geen anomaliegegevens',
  '{passed}/{total} PASSED': '{passed}/{total} GESLAAGD',
  '{count} REGRESSION DETECTED': '{count} REGRESSIE GEDETECTEERD',
  '{count} REGRESSIONS DETECTED': '{count} REGRESSIES GEDETECTEERD',
  'REGRESSIONS DETECTED': 'REGRESSIES GEDETECTEERD',
  'NO REGRESSIONS': 'GEEN REGRESSIES',
  'NOT EVALUATED': 'NIET GEËVALUEERD',
  '{count} data points': '{count} datapunten',
};
