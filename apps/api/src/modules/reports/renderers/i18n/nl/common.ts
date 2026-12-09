/** Shared Dutch strings: section titles, report chrome, words several renderers use. */
export const COMMON: Record<string, string> = {
  // Default section titles (SECTION_RENDER_TITLES). Display only — anchors stay English.
  'Report Header': 'Rapportkop',
  'Index': 'Inhoudsopgave',
  'Text': 'Tekst',
  'SLO Results': 'SLO-resultaten',
  'Apdex Report': 'Apdex-rapport',
  'Transaction Response Times': 'Responstijden per transactie',
  'Anomaly Detection': 'Anomaliedetectie',
  'AWR Analysis': 'AWR-analyse',
  'Trends': 'Trends',
  'Comparisons': 'Vergelijkingen',
  'Custom Graphs': 'Grafieken',
  'Top 10 Lists': 'Top 10-lijsten',
  'Error Analysis': 'Foutanalyse',
  'Dynatrace Hosts': 'Dynatrace-hosts',
  'Comments': 'Opmerkingen',
  'Loki Logs': 'Loki-logs',
  'Elasticsearch Logs': 'Elasticsearch-logs',

  // Report chrome (compileHtml / compilePreviewHtml)
  'Perfana Performance Report': 'Perfana-performancerapport',
  'Section Preview: {title}': 'Voorbeeld sectie: {title}',
  'Generated: {date}': 'Gegenereerd: {date}',
  'Perfana Performance Analysis Platform': 'Perfana Performance Analysis Platform',
  'Continuous Performance Testing & Analysis': 'Continu performancetesten & analyseren',

  // Retention notices (retention-notice.ts)
  'The error samples of this test run were removed by data retention on {date}, so there is no error breakdown to show.':
    'De foutsamples van deze testrun zijn op {date} verwijderd door dataretentie, dus er is geen foutoverzicht om te tonen.',
  'Raw samples were removed by data retention on {date}. These figures come from the stored transaction statistics, so percentiles are approximate. The chart is left out once the aggregated data behind it is gone too, or when another test run of the same system and environment ran at the same time.':
    'De ruwe samples zijn op {date} verwijderd door dataretentie. Deze cijfers komen uit de opgeslagen transactiestatistieken, dus percentielen zijn bij benadering. De grafiek vervalt zodra ook de geaggregeerde data erachter verdwenen is, of wanneer tegelijkertijd een andere testrun van hetzelfde systeem en dezelfde omgeving liep.',
  'Raw samples were removed by data retention on {date}. These figures come from the stored transaction statistics, so percentiles and Apdex scores are approximate, and peak throughput is missing once the aggregated data is gone too.':
    'De ruwe samples zijn op {date} verwijderd door dataretentie. Deze cijfers komen uit de opgeslagen transactiestatistieken, dus percentielen en Apdex-scores zijn bij benadering, en de piekdoorvoer ontbreekt zodra ook de geaggregeerde data verdwenen is.',
  'The raw samples of this test run were removed by data retention on {date}. A graph drawn from them is empty; graphs drawn from stored statistics, such as trends, are unaffected.':
    'De ruwe samples van deze testrun zijn op {date} verwijderd door dataretentie. Een grafiek die daarop is gebaseerd, is leeg; grafieken op basis van opgeslagen statistieken, zoals trends, blijven ongewijzigd.',
  'The raw metric series of this test run were removed by data retention on {date}. A graph drawn from them is empty; graphs drawn from stored statistics, such as trends, are unaffected.':
    'De ruwe metriekreeksen van deze testrun zijn op {date} verwijderd door dataretentie. Een grafiek die daarop is gebaseerd, is leeg; grafieken op basis van opgeslagen statistieken, zoals trends, blijven ongewijzigd.',
  'The raw samples and raw metric series of this test run were removed by data retention on {date}. A graph drawn from them is empty; graphs drawn from stored statistics, such as trends, are unaffected.':
    'De ruwe samples en ruwe metriekreeksen van deze testrun zijn op {date} verwijderd door dataretentie. Een grafiek die daarop is gebaseerd, is leeg; grafieken op basis van opgeslagen statistieken, zoals trends, blijven ongewijzigd.',
};
