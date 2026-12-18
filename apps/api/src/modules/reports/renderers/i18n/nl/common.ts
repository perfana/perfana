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

  // Distributed Tracing section (distributed-tracing-renderer.ts)
  'Distributed Tracing': 'Gedistribueerde tracing',
  'No test run data available for the distributed tracing.': 'Geen testrungegevens beschikbaar voor de gedistribueerde tracing.',
  'No tracing service, scenario or transaction is configured for this section.': 'Voor deze sectie is geen tracingservice, scenario of transactie ingesteld.',
  'The test run has not finished, so its traces have no window yet.': 'De testrun is nog niet afgerond, dus de traces hebben nog geen tijdvenster.',
  'Trace data could not be loaded.': 'Tracegegevens konden niet worden geladen.',
  "No tracing service is set up for this run's system and environment.": 'Er is geen tracingservice ingesteld voor het systeem en de omgeving van deze run.',
  'No traces of this request were found in the run window.': 'Voor dit verzoek zijn geen traces gevonden in het tijdvenster van de run.',
  '{count} analysed': '{count} geanalyseerd',
  'Traces found': 'Gevonden traces',
  'Error rate': 'Foutpercentage',
  '{count} error spans': '{count} foutspans',
  'Where the time goes': 'Waar de tijd naartoe gaat',
  'Calls': 'Aanroepen',
  'Avg self (ms)': 'Gem. eigen tijd (ms)',
  'Total self (ms)': 'Totale eigen tijd (ms)',
  'Errors': 'Fouten',
  'The comparison could not be computed.': 'De vergelijking kon niet worden berekend.',
  'One of the two runs has no traces of this request, so there is nothing to compare.': 'Een van de twee runs heeft geen traces van dit verzoek, dus er valt niets te vergelijken.',
  'Likely root cause': 'Waarschijnlijke oorzaak',
  'Measure': 'Meting',
  'Current': 'Huidig',
  'Change': 'Verschil',
  'Average duration': 'Gemiddelde duur',
  'Spans behind the slowdown': 'Spans achter de vertraging',
  'Own-time increase (ms)': 'Toename eigen tijd (ms)',
  'Share of increase': 'Aandeel in de toename',
  'No span accounts for a measurable part of the slowdown.': 'Geen enkele span verklaart een meetbaar deel van de vertraging.',
  'New spans': 'Nieuwe spans',
  'Missing spans': 'Ontbrekende spans',
  'None': 'Geen',
  'Comparison with the baseline run': 'Vergelijking met de baseline-run',
  'The baseline run is not available to you, or it has not finished.': 'De baseline-run is voor jou niet beschikbaar of is nog niet afgerond.',
  'vs baseline run': 'versus baseline-run',
  'Scenario': 'Scenario',
  'Transaction': 'Transactie',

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
  'Response times and traces': 'Responstijden en traces',
  'Trace durations': 'Duur van traces',
  'minutes into the run': 'minuten na de start van de run',
  'Response times are not kept for this run: data retention removed its raw samples.':
    'De responstijden van deze run worden niet bewaard: dataretentie heeft de ruwe samples verwijderd.',
  'Response times could not be loaded.': 'De responstijden konden niet worden geladen.',
  '{count} of {total} analysed traces are plotted': '{count} van {total} geanalyseerde traces zijn weergegeven',
};
