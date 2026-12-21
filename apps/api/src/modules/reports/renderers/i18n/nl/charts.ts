/** Dutch strings for the charts renderers. Keyed by the exact English text passed to t(). */
export const CHARTS: Record<string, string> = {
  // ---- Shared by several chart renderers ----
  'Current': 'Huidig',
  'Baseline': 'Baseline',
  'Other': 'Overig',
  'Series': 'Reeks',
  'whole test': 'hele test',
  'Transaction': 'Transactie',
  'Request': 'Request',
  '{count} series': '{count} reeksen',
  '{count} panel': '{count} panel',
  '{count} panels': '{count} panels',
  '{count} transactions': '{count} transacties',
  'runs': 'runs',

  // ---- Comparisons ----
  'Control group mean': 'Gemiddelde controlegroep',
  'Graph &middot; current solid, baseline dashed, both from their own start':
    'Grafiek &middot; huidige run doorgetrokken, baseline gestippeld, beide vanaf hun eigen start',
  'baseline has no series for this metric': 'de baseline heeft geen reeks voor deze metriek',
  'Graph &middot; current solid, control-group mean dashed':
    'Grafiek &middot; huidige run doorgetrokken, gemiddelde controlegroep gestippeld',
  'the control group has no mean for this metric': 'de controlegroep heeft geen gemiddelde voor deze metriek',
  'the mean is drawn only when the section shows the Avg column':
    'het gemiddelde wordt alleen getekend wanneer de sectie de kolom Avg toont',
  '(+{count} more)': '(+{count} meer)',
  'no baseline run is configured for this section.': 'er is voor deze sectie geen baseline-run ingesteld.',
  'this section was rendered without a test run.': 'deze sectie is zonder testrun gegenereerd.',
  'this run has no control group yet. Anomaly detection builds one from earlier runs of the same system, environment and workload — the first runs have none, and a run whose analysis has not finished has none yet.':
    'deze run heeft nog geen controlegroep. Anomaliedetectie stelt die samen uit eerdere runs van hetzelfde systeem, dezelfde omgeving en dezelfde workload — de eerste runs hebben er geen, en een run waarvan de analyse nog niet klaar is ook nog niet.',
  'this is the first run for its system, environment and workload — there is no previous run behind it.':
    'dit is de eerste run voor dit systeem, deze omgeving en deze workload — er is geen eerdere run.',
  'earlier runs exist for its system, environment and workload, but none of them had its SLOs evaluated — so none could be selected as a known-good baseline.':
    'er zijn eerdere runs voor dit systeem, deze omgeving en deze workload, maar bij geen van alle zijn de SLO\'s geëvalueerd — dus geen enkele kon als betrouwbare baseline worden gekozen.',
  'no earlier run for its system, environment and workload passed its SLOs.':
    'geen eerdere run voor dit systeem, deze omgeving en deze workload heeft aan zijn SLO\'s voldaan.',
  'nothing in this section pairs with its control group ({count} run). Anomaly detection does not pool the URL panels or the "All aggregated" series, and the group may hold no {source} statistics for the rest yet, or only under another metrics source — re-evaluate the run if it stays empty.':
    'niets in deze sectie is te koppelen aan de controlegroep ({count} run). Anomaliedetectie bundelt de URL-panels en de reeks "All aggregated" niet, en de groep bevat voor de rest mogelijk nog geen {source}-statistieken, of alleen onder een andere metriekbron — evalueer de run opnieuw als dit leeg blijft.',
  'nothing in this section pairs with its control group ({count} runs). Anomaly detection does not pool the URL panels or the "All aggregated" series, and the group may hold no {source} statistics for the rest yet, or only under another metrics source — re-evaluate the run if it stays empty.':
    'niets in deze sectie is te koppelen aan de controlegroep ({count} runs). Anomaliedetectie bundelt de URL-panels en de reeks "All aggregated" niet, en de groep bevat voor de rest mogelijk nog geen {source}-statistieken, of alleen onder een andere metriekbron — evalueer de run opnieuw als dit leeg blijft.',
  'this run has no {source} statistics to compare — check that its analysis has finished and that it collected {source} data.':
    'deze run heeft geen {source}-statistieken om te vergelijken — controleer of de analyse klaar is en of er {source}-gegevens zijn verzameld.',
  'baseline run {id} returned no metrics comparable with this run — check that it exists and collected {source} data.':
    'baseline-run {id} leverde geen metrieken op die met deze run te vergelijken zijn — controleer of die bestaat en {source}-gegevens heeft verzameld.',
  'No comparison data available: {reason}': 'Geen vergelijkingsgegevens beschikbaar: {reason}',
  '{count} regressions': '{count} regressies',
  '{count} warnings': '{count} waarschuwingen',
  '{count} within range': '{count} binnen bereik',
  'Show rows with': 'Toon rijen met',
  'Show rows': 'Toon rijen',
  'Comparing current run {current} against its control group: the {runs} anomaly detection compares it with{list}':
    'Vergelijking van huidige run {current} met de controlegroep: de {runs} waarmee anomaliedetectie deze run vergelijkt{list}',
  '{count} earlier run': '{count} eerdere run',
  '{count} earlier runs': '{count} eerdere runs',
  'Comparing current run {current} against baseline run {baseline}':
    'Vergelijking van huidige run {current} met baseline-run {baseline}',
  'changes &lt; {value} treated as none': 'veranderingen &lt; {value} gelden als geen verandering',
  'Each cell shows {current} &#183; vs control group &#183; &#916;%. Bar shows regression magnitude.':
    'Elke cel toont {current} &#183; vs controlegroep &#183; &#916;%. De balk toont de omvang van de regressie.',
  'Each cell shows {current} &#183; vs baseline &#183; &#916;%. Bar shows regression magnitude.':
    'Elke cel toont {current} &#183; vs baseline &#183; &#916;%. De balk toont de omvang van de regressie.',
  'current': 'huidig',
  'All': 'Alle',
  'Regressions': 'Regressies',
  'Warnings': 'Waarschuwingen',
  'Within range': 'Binnen bereik',
  'Show only groups with': 'Toon alleen groepen met',
  'Show only': 'Toon alleen',
  'Show diff as': 'Toon verschil als',
  'Abs': 'Abs',
  'Hosts': 'Hosts',
  '{count} metrics': '{count} metrieken',
  'Metric': 'Metriek',
  'Performance metrics': 'Performancemetrieken',

  // ---- Trends ----
  'Performance Trends': 'Performancetrends',
  'No test run data available for trends analysis.': 'Geen testrungegevens beschikbaar voor trendanalyse.',
  'No previous runs found for trend comparison. Trends require at least two completed runs with the same system, environment, and workload.':
    'Geen eerdere runs gevonden voor trendvergelijking. Trends vereisen ten minste twee afgeronde runs met hetzelfde systeem, dezelfde omgeving en dezelfde workload.',
  '{count} runs compared': '{count} runs vergeleken',
  'Aggregated Performance Trends': 'Geaggregeerde performancetrends',
  'Run History': 'Rungeschiedenis',
  '{change} vs previous run': '{change} t.o.v. vorige run',
  'and {count} more series': 'en nog {count} reeksen',
  'One column per run, oldest first. Each value is marked against the run before it: ▲ up, ▼ down — amber past 10%, red past 50%. A decrease reads as good.':
    'Eén kolom per run, oudste eerst. Elke waarde is afgezet tegen de run ervoor: ▲ omhoog, ▼ omlaag — oranje boven 10%, rood boven 50%. Een afname geldt als goed.',
  'Avg Response Time': 'Gem. responstijd',
  'P95 Response Time': 'P95-responstijd',
  'Error Rate': 'Foutpercentage',
  'Total Transactions': 'Totaal transacties',
  '{delta} vs previous': '{delta} t.o.v. vorige',
  'Test Run': 'Testrun',
  'Run Date': 'Rundatum',
  'Release': 'Release',
  'Duration': 'Duur',
  'Average transaction response times': 'Gemiddelde responstijden transacties',
  'Errors': 'Fouten',
  'Transactions': 'Transacties',
  'Anomalies': 'Anomalieën',
  'Annotations': 'Annotaties',
  'N/A': 'N.V.T.',
  'PASS': 'GESLAAGD',
  'FAIL': 'GEFAALD',
  'OK': 'OK',
  'ANOMALIES': 'ANOMALIEËN',

  // ---- Graphs ----
  'No test run data available for graph rendering.': 'Geen testrungegevens beschikbaar om grafieken te tekenen.',
  'No metrics data found for the selected presets.': 'Geen metriekgegevens gevonden voor de geselecteerde presets.',
  '{count} preset': '{count} preset',
  '{count} presets': '{count} presets',
  'No aggregated performance-test data found for this test run.':
    'Geen geaggregeerde performancetestgegevens gevonden voor deze testrun.',
  'No charts selected. Choose graph, trends or compare presets in the section configuration.':
    'Geen grafieken geselecteerd. Kies graph-, trends- of vergelijkpresets in de sectie-instellingen.',
  'No metrics data found for the selected panels.': 'Geen metriekgegevens gevonden voor de geselecteerde panels.',
  'The trends preset this section selects no longer exists. Re-select presets in the section configuration.':
    'De trendpreset die deze sectie selecteert bestaat niet meer. Selecteer opnieuw presets in de sectie-instellingen.',
  'The {count} trends presets this section selects no longer exist. Re-select presets in the section configuration.':
    'De {count} trendpresets die deze sectie selecteert bestaan niet meer. Selecteer opnieuw presets in de sectie-instellingen.',
  'The preset this section selects no longer exists. Re-select presets in the section configuration.':
    'De preset die deze sectie selecteert bestaat niet meer. Selecteer opnieuw presets in de sectie-instellingen.',
  'The {count} presets this section selects no longer exist. Re-select presets in the section configuration.':
    'De {count} presets die deze sectie selecteert bestaan niet meer. Selecteer opnieuw presets in de sectie-instellingen.',
  '{count} trend preset': '{count} trendpreset',
  '{count} trend presets': '{count} trendpresets',
  'No metrics data found for this preset in this test run.': 'Geen metriekgegevens gevonden voor deze preset in deze testrun.',
  'No trend data found for this preset in the run window.': 'Geen trendgegevens gevonden voor deze preset in het runvenster.',
  '{count} compare preset': '{count} vergelijkpreset',
  '{count} compare presets': '{count} vergelijkpresets',
  'The compare presets this section selects no longer exist. Re-select presets in the section configuration.':
    'De vergelijkpresets die deze sectie selecteert bestaan niet meer. Selecteer opnieuw presets in de sectie-instellingen.',
  '{count} of the compare presets this section selects no longer exist. Re-select presets in the section configuration.':
    '{count} van de vergelijkpresets die deze sectie selecteert bestaan niet meer. Selecteer opnieuw presets in de sectie-instellingen.',
  'This compare preset has no run to compare against: it was saved against a control group, or against no run.':
    'Deze vergelijkpreset heeft geen run om mee te vergelijken: hij is opgeslagen met een controlegroep, of zonder run.',
  '{metric} (baseline)': '{metric} (basislijn)',
  'The baseline run has no series for this preset.': 'De basislijnrun heeft geen reeksen voor deze preset.',
  // "All aggregated" stays: it is the series' name in the app and in the transactions table.
  'All aggregated — Transaction response time (avg)': 'All aggregated — Responstijd transacties (gem.)',
  'All aggregated — Request response time (avg)': 'All aggregated — Responstijd requests (gem.)',
  'All aggregated — Error percentage': 'All aggregated — Foutpercentage',

  // ---- Transaction response times ----
  'Scenario "{names}" not found. Available scenarios will be listed here when transaction data is available.':
    'Scenario "{names}" niet gevonden. Beschikbare scenario\'s worden hier getoond zodra er transactiegegevens zijn.',
  'Response Times Over Time - {scenario}': 'Responstijden in de tijd - {scenario}',
  'No time series data available for this scenario.': 'Geen tijdreeksgegevens beschikbaar voor dit scenario.',
  'Avg (ms)': 'Gem. (ms)',
  'Pass': 'Geslaagd',
  'Fail': 'Gefaald',
  'Err %': 'Fout %',
  '{count} requests': '{count} requests',
  // Controller bands
  'parallel': 'parallel',
  'loop': 'lus',
  'conditional': 'voorwaardelijk',
  'one per pass': 'één per doorloop',
};
