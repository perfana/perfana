import { DataSource } from 'typeorm';
import { gunzipSync, gzipSync } from 'zlib';
import { createTestApp, closeTestApp, IntegrationTestContext } from '../../../test/helpers/integration-test.helper';
import { SutExportService } from './sut-export.service';
import { SutImportService } from './sut-import.service';

describe('SutImportService (integration)', () => {
  let ctx: IntegrationTestContext;
  let dataSource: DataSource;
  let exportService: SutExportService;
  let importService: SutImportService;
  const sutId = '44444444-4444-4444-4444-444444444444';
  const runUuid = '55555555-5555-5555-5555-555555555555';
  const runKey = 'roundtrip-run-1';
  const srcOrg = '66666666-6666-6666-6666-666666666666';
  const targetOrg = '77777777-7777-7777-7777-777777777777';
  const grafanaInstanceId = '88888888-8888-8888-8888-888888888888';
  const grafanaDashboardId = '99999999-9999-9999-9999-999999999999';
  const appDashboardId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

  const streamToBuffer = (s: NodeJS.ReadableStream): Promise<Buffer> =>
    new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      s.on('data', (c) => chunks.push(Buffer.from(c)));
      s.on('end', () => resolve(Buffer.concat(chunks)));
      s.on('error', reject);
    });

  beforeAll(async () => {
    ctx = await createTestApp([], [], [SutExportService, SutImportService]);
    dataSource = ctx.dataSource;
    exportService = ctx.module.get(SutExportService);
    importService = ctx.module.get(SutImportService);
    await dataSource.query(`INSERT INTO systems_under_test (id, name, description, organization_id) VALUES ($1,'roundtrip-sut','roundtrip-sut description',$2)`, [sutId, srcOrg]);
    await dataSource.query(`INSERT INTO test_runs (id, test_run_id, system_under_test_id, test_environment, workload, organization_id) VALUES ($1,$2,$3,'test','wl-1',$4)`, [runUuid, runKey, sutId, srcOrg]);
    await dataSource.query(
      `INSERT INTO grafana_instances (id, label, client_url, org_id, organization_id) VALUES ($1,'roundtrip-grafana','https://grafana.example.com','1',$2)`,
      [grafanaInstanceId, srcOrg],
    );
    await dataSource.query(
      `INSERT INTO grafana_dashboards (id, grafana_instance_id, grafana_id, uid, name, panels, organization_id) VALUES ($1,$2,1,'roundtrip-uid','roundtrip-dashboard','{}'::jsonb,$3)`,
      [grafanaDashboardId, grafanaInstanceId, srcOrg],
    );
    await dataSource.query(
      `INSERT INTO application_dashboards (id, system_under_test_id, test_environment, grafana_instance_id, grafana_dashboard_id, dashboard_name, dashboard_label, organization_id)
       VALUES ($1,$2,'test',$3,$4,'roundtrip-app-dashboard','roundtrip-label',$5)`,
      [appDashboardId, sutId, grafanaInstanceId, grafanaDashboardId, srcOrg],
    );
  });

  afterAll(async () => {
    await dataSource.query(`DELETE FROM application_dashboards WHERE id = $1`, [appDashboardId]);
    await dataSource.query(`DELETE FROM grafana_dashboards WHERE id = $1`, [grafanaDashboardId]);
    await dataSource.query(`DELETE FROM grafana_instances WHERE id = $1`, [grafanaInstanceId]);
    await dataSource.query(`DELETE FROM test_runs WHERE id = $1`, [runUuid]);
    await dataSource.query(`DELETE FROM systems_under_test WHERE id = $1`, [sutId]);
    await closeTestApp(ctx);
  });

  it('round-trips a SUT and remaps organization_id to the target org', async () => {
    const stream = await exportService.export(sutId, { testRunIds: [runUuid], includeOptional: true, includeRaw: false });
    const bundle = await streamToBuffer(stream);

    // Simulate a clean dev DB: delete the source rows, then import.
    await dataSource.query(`DELETE FROM application_dashboards WHERE id = $1`, [appDashboardId]);
    await dataSource.query(`DELETE FROM grafana_dashboards WHERE id = $1`, [grafanaDashboardId]);
    await dataSource.query(`DELETE FROM grafana_instances WHERE id = $1`, [grafanaInstanceId]);
    await dataSource.query(`DELETE FROM test_runs WHERE id = $1`, [runUuid]);
    await dataSource.query(`DELETE FROM systems_under_test WHERE id = $1`, [sutId]);

    const summary = await importService.import(bundle, targetOrg);
    expect(summary.sutId).toBe(sutId);
    expect(summary.rowCounts['test_runs']).toBe(1);

    const sut = await dataSource.query(`SELECT organization_id FROM systems_under_test WHERE id = $1`, [sutId]);
    expect(sut[0].organization_id).toBe(targetOrg); // remapped, not srcOrg
    const run = await dataSource.query(`SELECT test_run_id, organization_id FROM test_runs WHERE id = $1`, [runUuid]);
    expect(run[0].test_run_id).toBe(runKey); // key preserved
    expect(run[0].organization_id).toBe(targetOrg);

    const appDash = await dataSource.query(
      `SELECT id, organization_id FROM application_dashboards WHERE id = $1`,
      [appDashboardId],
    );
    expect(appDash).toHaveLength(1); // proves the corrected byReference SQL round-tripped rows
    expect(appDash[0].organization_id).toBe(targetOrg); // org remap covers app dashboards too
  });

  // The point of idempotency: one SUT can be exported a few test runs at a time and the parts
  // imported one after another, in any order, without the second bundle colliding with the first.
  it('merges bundles into an existing SUT so one SUT can arrive in several parts', async () => {
    const runUuid2 = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    const runKey2 = 'roundtrip-run-2';
    const exportRuns = (ids: string[]) =>
      exportService
        .export(sutId, { testRunIds: ids, includeOptional: false, includeRaw: false })
        .then(streamToBuffer);

    try {
      await dataSource.query(
        `INSERT INTO test_runs (id, test_run_id, system_under_test_id, test_environment, workload, organization_id) VALUES ($1,$2,$3,'test','wl-1',$4)`,
        [runUuid2, runKey2, sutId, targetOrg],
      );
      const partA = await exportRuns([runUuid]);
      const partB = await exportRuns([runUuid2]);
      // Target has part A only — part B is the follow-up bundle.
      await dataSource.query(`DELETE FROM test_runs WHERE id = $1`, [runUuid2]);

      // Part A is entirely present already: merged, nothing written, nothing thrown.
      const a = await importService.import(partA, targetOrg);
      expect(a.mergedIntoExisting).toBe(true);
      expect(a.rowCounts['test_runs']).toBe(0);
      expect(a.skippedCounts['test_runs']).toBe(1);

      // Part B adds its run to the same SUT.
      const b = await importService.import(partB, targetOrg);
      expect(b.mergedIntoExisting).toBe(true);
      expect(b.rowCounts['test_runs']).toBe(1);

      // Replaying part B is a no-op, not a duplicate and not a 23505.
      const replay = await importService.import(partB, targetOrg);
      expect(replay.rowCounts['test_runs']).toBe(0);
      expect(replay.skippedCounts['test_runs']).toBe(1);

      const runs = await dataSource.query(
        `SELECT count(*)::int AS n FROM test_runs WHERE system_under_test_id = $1`,
        [sutId],
      );
      expect(runs[0].n).toBe(2);
    } finally {
      await dataSource.query(`DELETE FROM test_runs WHERE id = $1`, [runUuid2]);
    }
  });

  // Both guards below replace a 23505 that the blanket ON CONFLICT DO NOTHING would otherwise
  // swallow. Swallowing them is what makes them dangerous: the row is silently skipped and
  // counted as "already present" while the rest of the bundle writes on top of a foreign run.
  it('refuses a bundle whose test run key belongs to a different run here', async () => {
    const foreignUuid = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
    const stream = await exportService.export(sutId, {
      testRunIds: [runUuid],
      includeOptional: false,
      includeRaw: false,
    });
    const bundle = await streamToBuffer(stream);

    try {
      // Same run KEY, different uuid — exactly what two environments running one suite produce.
      await dataSource.query(`DELETE FROM test_runs WHERE id = $1`, [runUuid]);
      await dataSource.query(
        `INSERT INTO test_runs (id, test_run_id, system_under_test_id, test_environment, workload, organization_id) VALUES ($1,$2,$3,'test','wl-1',$4)`,
        [foreignUuid, runKey, sutId, targetOrg],
      );

      await expect(importService.import(bundle, targetOrg)).rejects.toThrow(
        /already belong to a different test run/i,
      );
    } finally {
      await dataSource.query(`DELETE FROM test_runs WHERE id = $1`, [foreignUuid]);
      await dataSource.query(
        `INSERT INTO test_runs (id, test_run_id, system_under_test_id, test_environment, workload, organization_id) VALUES ($1,$2,$3,'test','wl-1',$4)`,
        [runUuid, runKey, sutId, targetOrg],
      );
    }
  });

  it('refuses to merge an existing SUT into a different organization', async () => {
    const otherOrg = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
    const stream = await exportService.export(sutId, {
      testRunIds: [runUuid],
      includeOptional: false,
      includeRaw: false,
    });
    const bundle = await streamToBuffer(stream);

    // The SUT row would keep org targetOrg while its new runs got otherOrg — a split that hides
    // the runs from both organizations at once.
    await expect(importService.import(bundle, otherOrg)).rejects.toThrow(
      /already exists in organization/i,
    );
  });

  it('assigns a fresh serial id for ds_panels instead of colliding on the source id', async () => {
    // ds_panels.id is an env-local serial int; a source id will already be taken in
    // the target. Import must drop it and let the sequence assign a new one, not 23505.
    const fixtureSut = '11111111-0000-0000-0000-000000000009';
    const manifestSut = '11111111-0000-0000-0000-00000000000a'; // must NOT exist → passes pre-check
    const gi = '11111111-0000-0000-0000-000000000001';
    const gd = '11111111-0000-0000-0000-000000000002';
    const ad = '11111111-0000-0000-0000-000000000003';
    const panelRunKey = 'serial-collision-run';
    try {
      await dataSource.query(`INSERT INTO systems_under_test (id, name, description, organization_id) VALUES ($1,'serial-collision-sut','sc',$2)`, [fixtureSut, targetOrg]);
      await dataSource.query(`INSERT INTO grafana_instances (id, label, client_url, org_id, organization_id) VALUES ($1,'sc-grafana','https://g.example.com','1',$2)`, [gi, targetOrg]);
      await dataSource.query(`INSERT INTO grafana_dashboards (id, grafana_instance_id, grafana_id, uid, name, panels, organization_id) VALUES ($1,$2,1,'sc-uid','sc-dash','{}'::jsonb,$3)`, [gd, gi, targetOrg]);
      await dataSource.query(`INSERT INTO application_dashboards (id, system_under_test_id, test_environment, grafana_instance_id, grafana_dashboard_id, dashboard_name, dashboard_label, organization_id) VALUES ($1,$2,'test',$3,$4,'sc-app','sc-label',$5)`, [ad, fixtureSut, gi, gd, targetOrg]);

      // Seed an existing panel and capture its serial id — the bundle will reuse it.
      const seeded = await dataSource.query(
        `INSERT INTO ds_panels (test_run_id, application_dashboard_id, organization_id) VALUES ('existing-run',$1,$2) RETURNING id`,
        [ad, targetOrg],
      );
      const existingId: number = seeded[0].id;

      const lines = [
        JSON.stringify({ __manifest__: { schemaVersion: 1, sourceSutId: manifestSut, sutName: 'serial-collision' } }),
        JSON.stringify({ __table__: 'ds_panels' }),
        // created_at/updated_at mirror a real export row (full rows); the column-explicit
        // insert takes JSON values verbatim rather than the column default.
        JSON.stringify({ id: existingId, test_run_id: panelRunKey, application_dashboard_id: ad, organization_id: srcOrg, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' }),
      ];
      const bundle = gzipSync(Buffer.from(lines.join('\n') + '\n'));

      const summary = await importService.import(bundle, targetOrg);
      expect(summary.rowCounts['ds_panels']).toBe(1);

      const imported = await dataSource.query(`SELECT id, organization_id FROM ds_panels WHERE test_run_id = $1`, [panelRunKey]);
      expect(imported).toHaveLength(1);
      expect(imported[0].id).not.toBe(existingId); // fresh serial id, not the colliding source id
      expect(imported[0].organization_id).toBe(targetOrg); // org still remapped
    } finally {
      await dataSource.query(`DELETE FROM ds_panels WHERE test_run_id IN ('existing-run', $1)`, [panelRunKey]);
      await dataSource.query(`DELETE FROM application_dashboards WHERE id = $1`, [ad]);
      await dataSource.query(`DELETE FROM grafana_dashboards WHERE id = $1`, [gd]);
      await dataSource.query(`DELETE FROM grafana_instances WHERE id = $1`, [gi]);
      await dataSource.query(`DELETE FROM systems_under_test WHERE id = $1`, [fixtureSut]);
    }
  });

  // Value: protects=a SUT with a tracing service imports: the service follows its instance, onto the local
  // instance holding the same (UNIQUE) label when the bundle's loses ON CONFLICT, and a service whose
  // instance is nowhere is dropped instead of aborting the import; fails_when=tracing_instances leaves the
  // export, the label remap is removed (23503 on tracing_services) or the orphan drop is removed (23503 on
  // a bundle exported before instances travelled); why_new=no case carried a tracing service; seam=none;
  // no_claim=what the tracing card shows for the remapped instance.
  it('imports tracing services onto a local instance with the same label, and drops ones with no instance', async () => {
    const manifestSut = '22222222-0000-0000-0000-00000000000a';
    const bundleInstance = '22222222-0000-0000-0000-000000000001';
    const localInstance = '22222222-0000-0000-0000-000000000002';
    const goneInstance = '22222222-0000-0000-0000-000000000003';
    const kept = '22222222-0000-0000-0000-000000000011';
    const orphan = '22222222-0000-0000-0000-000000000012';
    try {
      await dataSource.query(
        `INSERT INTO tracing_instances (id, label, tracing_url, tracing_ui, organization_id) VALUES ($1,'tr-tempo','https://tempo.local','tempo',$2)`,
        [localInstance, targetOrg],
      );
      const svc = (id: string, instance: string) =>
        JSON.stringify({ id, system_under_test_id: manifestSut, test_environment: 'test', workload: 'wl', tracing_instance_id: instance, service_names: ['api'], organization_id: srcOrg });
      const lines = [
        JSON.stringify({ __manifest__: { schemaVersion: 1, sourceSutId: manifestSut, sutName: 'tracing-sut' } }),
        JSON.stringify({ __table__: 'tracing_instances' }),
        JSON.stringify({ id: bundleInstance, label: 'tr-tempo', tracing_url: 'https://tempo.source', tracing_ui: 'tempo', organization_id: srcOrg }),
        JSON.stringify({ __table__: 'systems_under_test' }),
        JSON.stringify({ id: manifestSut, name: 'tracing-sut', description: 'd', organization_id: srcOrg }),
        JSON.stringify({ __table__: 'tracing_services' }),
        svc(kept, bundleInstance),
        svc(orphan, goneInstance),
      ];
      const summary = await importService.import(gzipSync(Buffer.from(lines.join('\n') + '\n')), targetOrg);

      expect(summary.rowCounts['tracing_services']).toBe(1);
      expect(summary.droppedCounts['tracing_services']).toBe(1);
      const rows = await dataSource.query(`SELECT id, tracing_instance_id FROM tracing_services WHERE system_under_test_id = $1`, [manifestSut]);
      expect(rows).toEqual([{ id: kept, tracing_instance_id: localInstance }]);
    } finally {
      await dataSource.query(`DELETE FROM tracing_services WHERE system_under_test_id = $1`, [manifestSut]);
      await dataSource.query(`DELETE FROM systems_under_test WHERE id = $1`, [manifestSut]);
      await dataSource.query(`DELETE FROM tracing_instances WHERE id = ANY($1::uuid[])`, [[bundleInstance, localInstance]]);
    }
  });

  // Value: protects=a bundle exported before a NOT NULL DEFAULT column existed still imports, on both the
  // plain and the SERIAL_ID_TABLES insert path, with the column taking its DEFAULT; fails_when=writeRows
  // names a catalog column the bundle rows lack (json_populate_recordset turns the missing key into NULL
  // -> 23502), or the serial path stops omitting `id`; why_new=the existing serial test sends full rows
  // (created_at/updated_at present) and the compare-template/series-grouping specs mock the manager, so
  // nothing exercised a real DEFAULT; seam=none; no_claim=does not cover a key the catalog lacks
  // (a column dropped since export) or notification_channels.notify_on_comment specifically.
  it('lets a column the bundle predates take its DEFAULT, on the plain and the serial-id path', async () => {
    const fixtureSut = '13131313-0000-0000-0000-000000000001';
    const manifestSut = '13131313-0000-0000-0000-000000000002'; // must NOT exist → passes pre-check
    const gi = '13131313-0000-0000-0000-000000000003';
    const gd = '13131313-0000-0000-0000-000000000004';
    const ad = '13131313-0000-0000-0000-000000000005';
    const importedGi = '13131313-0000-0000-0000-000000000006';
    const panelRunKey = 'old-bundle-default-run';
    try {
      await dataSource.query(`INSERT INTO systems_under_test (id, name, description, organization_id) VALUES ($1,'old-bundle-sut','ob',$2)`, [fixtureSut, targetOrg]);
      await dataSource.query(`INSERT INTO grafana_instances (id, label, client_url, org_id, organization_id) VALUES ($1,'ob-grafana','https://g.example.com','1',$2)`, [gi, targetOrg]);
      await dataSource.query(`INSERT INTO grafana_dashboards (id, grafana_instance_id, grafana_id, uid, name, panels, organization_id) VALUES ($1,$2,1,'ob-uid','ob-dash','{}'::jsonb,$3)`, [gd, gi, targetOrg]);
      await dataSource.query(`INSERT INTO application_dashboards (id, system_under_test_id, test_environment, grafana_instance_id, grafana_dashboard_id, dashboard_name, dashboard_label, organization_id) VALUES ($1,$2,'test',$3,$4,'ob-app','ob-label',$5)`, [ad, fixtureSut, gi, gd, targetOrg]);

      // Neither row carries use_proxy / created_at / updated_at — all NOT NULL with a DEFAULT —
      // exactly as a bundle exported before such a column was added.
      const lines = [
        JSON.stringify({ __manifest__: { schemaVersion: 1, sourceSutId: manifestSut, sutName: 'old-bundle' } }),
        JSON.stringify({ __table__: 'grafana_instances' }),
        JSON.stringify({ id: importedGi, label: 'ob-imported', client_url: 'https://g2.example.com', org_id: '1', organization_id: srcOrg }),
        JSON.stringify({ __table__: 'ds_panels' }),
        JSON.stringify({ id: 999999001, test_run_id: panelRunKey, application_dashboard_id: ad, organization_id: srcOrg }),
      ];
      const summary = await importService.import(gzipSync(Buffer.from(lines.join('\n') + '\n')), targetOrg);
      expect(summary.rowCounts['grafana_instances']).toBe(1);
      expect(summary.rowCounts['ds_panels']).toBe(1);

      const [inst] = await dataSource.query(`SELECT use_proxy, created_at, label FROM grafana_instances WHERE id = $1`, [importedGi]);
      expect(inst).toMatchObject({ use_proxy: false, label: 'ob-imported' });
      expect(inst.created_at).not.toBeNull();

      const panels = await dataSource.query(`SELECT id, created_at, organization_id FROM ds_panels WHERE test_run_id = $1`, [panelRunKey]);
      expect(panels).toHaveLength(1);
      expect(panels[0].id).not.toBe(999999001); // serial path still omits `id`
      expect(panels[0].created_at).not.toBeNull();
      expect(panels[0].organization_id).toBe(targetOrg);
    } finally {
      await dataSource.query(`DELETE FROM ds_panels WHERE test_run_id = $1`, [panelRunKey]);
      await dataSource.query(`DELETE FROM application_dashboards WHERE id = $1`, [ad]);
      await dataSource.query(`DELETE FROM grafana_dashboards WHERE id = $1`, [gd]);
      await dataSource.query(`DELETE FROM grafana_instances WHERE id = ANY($1)`, [[gi, importedGi]]);
      await dataSource.query(`DELETE FROM systems_under_test WHERE id = $1`, [fixtureSut]);
    }
  });

  // Series grouping (migration 1819). The rule FKs into the SUT and its application dashboard,
  // and the membership rows FK into both the dashboard and the rule (rule_id), so this only
  // lands if the bundle carries the rule first and neither id is remapped on the way in.
  it('round-trips series grouping rules and membership rows with their foreign keys intact', async () => {
    const sg = {
      sut: '12121212-0000-0000-0000-000000000001',
      gi: '12121212-0000-0000-0000-000000000002',
      gd: '12121212-0000-0000-0000-000000000003',
      ad: '12121212-0000-0000-0000-000000000004',
      rule: '12121212-0000-0000-0000-000000000005',
      run: '12121212-0000-0000-0000-000000000006',
    };
    const sgRunKey = 'series-grouping-run-1';
    const otherRunKey = 'series-grouping-run-not-selected';
    const cleanup = async (): Promise<void> => {
      await dataSource.query(`DELETE FROM ds_metric_series_groups WHERE test_run_id = ANY($1)`, [[sgRunKey, otherRunKey]]);
      await dataSource.query(`DELETE FROM series_grouping_rules WHERE id = $1`, [sg.rule]);
      await dataSource.query(`DELETE FROM application_dashboards WHERE id = $1`, [sg.ad]);
      await dataSource.query(`DELETE FROM grafana_dashboards WHERE id = $1`, [sg.gd]);
      await dataSource.query(`DELETE FROM grafana_instances WHERE id = $1`, [sg.gi]);
      await dataSource.query(`DELETE FROM test_runs WHERE id = $1`, [sg.run]);
      await dataSource.query(`DELETE FROM systems_under_test WHERE id = $1`, [sg.sut]);
    };
    const insertMembership = (runKey: string, metric: string): Promise<unknown> =>
      dataSource.query(
        `INSERT INTO ds_metric_series_groups
           (test_run_id, application_dashboard_id, panel_id, metric_name, group_name, aggregations, rule_id, rule_hash, organization_id)
         VALUES ($1,$2,101,$3,'pod-a','{avg,count}',$4,'abc123',$5)`,
        [runKey, sg.ad, metric, sg.rule, srcOrg],
      );

    try {
      await dataSource.query(`INSERT INTO systems_under_test (id, name, description, organization_id) VALUES ($1,'series-grouping-sut','sg',$2)`, [sg.sut, srcOrg]);
      await dataSource.query(`INSERT INTO test_runs (id, test_run_id, system_under_test_id, test_environment, workload, organization_id) VALUES ($1,$2,$3,'test','wl-1',$4)`, [sg.run, sgRunKey, sg.sut, srcOrg]);
      await dataSource.query(`INSERT INTO grafana_instances (id, label, client_url, org_id, organization_id) VALUES ($1,'sg-grafana','https://g.example.com','1',$2)`, [sg.gi, srcOrg]);
      await dataSource.query(`INSERT INTO grafana_dashboards (id, grafana_instance_id, grafana_id, uid, name, panels, organization_id) VALUES ($1,$2,1,'sg-uid','sg-dash','{}'::jsonb,$3)`, [sg.gd, sg.gi, srcOrg]);
      await dataSource.query(`INSERT INTO application_dashboards (id, system_under_test_id, test_environment, grafana_instance_id, grafana_dashboard_id, dashboard_name, dashboard_label, organization_id) VALUES ($1,$2,'test',$3,$4,'sg-app','sg-label',$5)`, [sg.ad, sg.sut, sg.gi, sg.gd, srcOrg]);
      await dataSource.query(
        `INSERT INTO series_grouping_rules (id, system_under_test_id, test_environment, workload, application_dashboard_id, preset, organization_id)
         VALUES ($1,$2,'test','wl-1',$3,'k8s-pod',$4)`,
        [sg.rule, sg.sut, sg.ad, srcOrg],
      );
      await insertMembership(sgRunKey, 'pod-a-7d9f8c6b5-x2x4z');
      await insertMembership(sgRunKey, 'pod-a-7d9f8c6b5-q8w3e');
      // A run that is not in the export selection: its memberships must not travel.
      await insertMembership(otherRunKey, 'pod-a-7d9f8c6b5-zzzzz');

      const bundle = await exportService
        .export(sg.sut, { testRunIds: [sg.run], includeOptional: false, includeRaw: false })
        .then(streamToBuffer);

      // Clean target: the importer needs the SUT absent to take the non-merge path. The bundle
      // carries the grafana instance and dashboard too, so nothing is re-seeded here.
      await cleanup();

      const summary = await importService.import(bundle, targetOrg);
      expect(summary.rowCounts['series_grouping_rules']).toBe(1);
      expect(summary.rowCounts['ds_metric_series_groups']).toBe(2);

      const rules = await dataSource.query(
        `SELECT id, system_under_test_id, application_dashboard_id, organization_id, team_id FROM series_grouping_rules WHERE system_under_test_id = $1`,
        [sg.sut],
      );
      expect(rules).toHaveLength(1);
      expect(rules[0]).toMatchObject({
        id: sg.rule, // same id: the memberships reference it
        application_dashboard_id: sg.ad,
        organization_id: targetOrg, // remapped
        team_id: null,
      });

      const groups = await dataSource.query(
        `SELECT test_run_id, application_dashboard_id, rule_id, organization_id FROM ds_metric_series_groups WHERE test_run_id = ANY($1)`,
        [[sgRunKey, otherRunKey]],
      );
      expect(groups).toHaveLength(2);
      for (const g of groups) {
        expect(g).toMatchObject({ test_run_id: sgRunKey, application_dashboard_id: sg.ad, rule_id: sg.rule, organization_id: targetOrg });
      }

      // Replaying the same bundle is a no-op: the composite PK absorbs it, with no purge.
      const replay = await importService.import(bundle, targetOrg);
      expect(replay.rowCounts['ds_metric_series_groups']).toBe(0);
      expect(replay.skippedCounts['ds_metric_series_groups']).toBe(2);
    } finally {
      await cleanup();
    }
  });

  // Test-run comments (design R9). Exported with their run, soft-deleted rows included; read
  // state stays behind; every imported comment is stamped announced so the target's
  // notification sweep never posts it; replies land after their roots.
  describe('test-run comments', () => {
    const c = {
      sut: '13131313-0000-0000-0000-000000000001',
      run: '13131313-0000-0000-0000-000000000002',
      root: '13131313-0000-0000-0000-000000000011',
      reply: '13131313-0000-0000-0000-000000000012',
      marker: '13131313-0000-0000-0000-000000000013',
      markerReply: '13131313-0000-0000-0000-000000000014',
      team: '13131313-0000-0000-0000-0000000000ee',
    };
    const commentRunKey = 'comments-run-1';
    const cleanup = async (): Promise<void> => {
      await dataSource.query(`DELETE FROM test_run_comment_reads WHERE test_run_id = $1`, [c.run]);
      // Stories first: their steps reference the comments (a deferred NO ACTION FK).
      await dataSource.query(`DELETE FROM test_run_stories WHERE test_run_id = $1`, [c.run]);
      await dataSource.query(`DELETE FROM test_run_comments WHERE test_run_id = $1`, [c.run]);
      await dataSource.query(`DELETE FROM test_runs WHERE id = $1`, [c.run]);
      await dataSource.query(`DELETE FROM systems_under_test WHERE id = $1`, [c.sut]);
    };
    const seedSutAndRun = async (org: string): Promise<void> => {
      await dataSource.query(`INSERT INTO systems_under_test (id, name, description, organization_id) VALUES ($1,'comments-sut','c',$2)`, [c.sut, org]);
      await dataSource.query(`INSERT INTO test_runs (id, test_run_id, system_under_test_id, test_environment, workload, organization_id) VALUES ($1,$2,$3,'test','wl-1',$4)`, [c.run, commentRunKey, c.sut, org]);
    };
    const insertComment = (
      id: string,
      opts: { parent?: string; body?: string; deleted?: boolean; markerSeq?: number; createdAt: string },
    ): Promise<unknown> =>
      dataSource.query(
        `INSERT INTO test_run_comments
           (id, test_run_id, card_key, parent_id, body, author_id, author_name, marker_seq, marker_time,
            organization_id, team_id, created_at, deleted_at, notified_at)
         VALUES ($1,$2,'graphs',$3,$4,'user-a','User A',$5,$6,$7,$8,$9,$10,NULL)`,
        [
          id, c.run, opts.parent ?? null, opts.deleted ? '' : (opts.body ?? 'text'),
          opts.markerSeq ?? null, opts.markerSeq ? '2026-11-01T10:05:00Z' : null,
          srcOrg, c.team, opts.createdAt, opts.deleted ? '2026-11-01T11:00:00Z' : null,
        ],
      );
    const exportBundle = (): Promise<Buffer> =>
      exportService
        .export(c.sut, { testRunIds: [c.run], includeOptional: false, includeRaw: false })
        .then(streamToBuffer);

    afterEach(cleanup);

    it('round-trips threads, keeps soft-deleted roots, and stamps every comment announced', async () => {
      await seedSutAndRun(srcOrg);
      // The reply is written with an EARLIER created_at than its root, so only the export's
      // roots-first ordering (not insertion order) can put it after its parent.
      await insertComment(c.root, { body: 'card thread', createdAt: '2026-11-01T10:10:00Z' });
      await insertComment(c.marker, { markerSeq: 1, createdAt: '2026-11-01T10:00:00Z' });
      await insertComment(c.reply, { parent: c.root, body: 'reply', createdAt: '2026-11-01T10:20:00Z' });
      await insertComment(c.markerReply, { parent: c.marker, body: 'under a deleted marker', createdAt: '2026-11-01T10:30:00Z' });
      await dataSource.query(`UPDATE test_run_comments SET deleted_at = '2026-11-01T11:00:00Z', body = '' WHERE id = $1`, [c.marker]);
      // Tags (migration 1829) travel as an ordinary column; a soft-deleted root keeps its own.
      await dataSource.query(`UPDATE test_run_comments SET tag = 'root-cause' WHERE id = $1`, [c.root]);
      await dataSource.query(`UPDATE test_run_comments SET tag = 'symptom' WHERE id = $1`, [c.marker]);
      await dataSource.query(
        `INSERT INTO test_run_comment_reads (user_id, test_run_id, card_key, last_seen_at, organization_id) VALUES ('user-b',$1,'graphs',now(),$2)`,
        [c.run, srcOrg],
      );

      const bundle = await exportBundle();
      await cleanup();

      const before = new Date();
      const summary = await importService.import(bundle, targetOrg);
      expect(summary.rowCounts['test_run_comments']).toBe(4);
      expect(summary.droppedCounts['test_run_comments']).toBeUndefined();

      const rows: Array<Record<string, any>> = await dataSource.query(
        `SELECT id, parent_id, body, deleted_at, marker_seq, organization_id, team_id, notified_at, tag
         FROM test_run_comments WHERE test_run_id = $1`,
        [c.run],
      );
      expect(rows).toHaveLength(4);
      const byId = new Map(rows.map((r) => [r.id, r]));
      expect(byId.get(c.root)!.tag).toBe('root-cause');
      expect(byId.get(c.marker)!.tag).toBe('symptom');
      expect(byId.get(c.reply)!.tag).toBeNull();
      expect(byId.get(c.reply)!.parent_id).toBe(c.root);
      expect(byId.get(c.markerReply)!.parent_id).toBe(c.marker);
      expect(byId.get(c.marker)).toMatchObject({ body: '', marker_seq: 1 });
      expect(byId.get(c.marker)!.deleted_at).not.toBeNull();
      for (const r of rows) {
        expect(r.organization_id).toBe(targetOrg);
        expect(r.team_id).toBeNull();
        // Source had NULL (unannounced): the target's sweep must never see these as new.
        expect(r.notified_at).not.toBeNull();
        expect(new Date(r.notified_at).getTime()).toBeGreaterThanOrEqual(before.getTime() - 1000);
      }

      const reads = await dataSource.query(`SELECT 1 FROM test_run_comment_reads WHERE test_run_id = $1`, [c.run]);
      expect(reads).toHaveLength(0);

      // Replay is a no-op.
      const replay = await importService.import(bundle, targetOrg);
      expect(replay.rowCounts['test_run_comments']).toBe(0);
      expect(replay.skippedCounts['test_run_comments']).toBe(4);
    });

    it('imports a reply listed before its root in one batch', async () => {
      // Merge path: the run is already here, the bundle carries only its comments.
      await seedSutAndRun(targetOrg);
      const lines = [
        JSON.stringify({ __manifest__: { schemaVersion: 1, sourceSutId: c.sut, sutName: 'comments-sut' } }),
        JSON.stringify({ __table__: 'test_run_comments' }),
        // A bundle from before migration 1828 carries no notified_at at all
        // (packages/shared/src/database/migrations/1828000000000-CommentNotifications.ts).
        JSON.stringify({ id: c.reply, test_run_id: c.run, card_key: 'graphs', parent_id: c.root, body: 'reply', author_id: 'u', author_name: 'U', organization_id: srcOrg, created_at: '2026-11-01T10:00:00Z', updated_at: '2026-11-01T10:00:00Z' }),
        JSON.stringify({ id: c.root, test_run_id: c.run, card_key: 'graphs', parent_id: null, body: 'root', author_id: 'u', author_name: 'U', organization_id: srcOrg, created_at: '2026-11-01T10:00:00Z', updated_at: '2026-11-01T10:00:00Z' }),
      ];
      const summary = await importService.import(gzipSync(Buffer.from(lines.join('\n') + '\n')), targetOrg);
      expect(summary.rowCounts['test_run_comments']).toBe(2);
      // ...nor a tag (migration 1829), which lands as NULL: untagged.
      const rows = await dataSource.query(`SELECT id, notified_at, tag FROM test_run_comments WHERE test_run_id = $1`, [c.run]);
      expect(rows).toHaveLength(2);
      for (const r of rows) expect(r.notified_at).not.toBeNull();
      for (const r of rows) expect(r.tag).toBeNull();
    });

    it('drops a reply whose root lost its marker number to a comment already here, instead of aborting', async () => {
      await seedSutAndRun(srcOrg);
      await insertComment(c.marker, { markerSeq: 1, body: 'source marker', createdAt: '2026-11-01T10:00:00Z' });
      await insertComment(c.markerReply, { parent: c.marker, body: 'reply', createdAt: '2026-11-01T10:01:00Z' });
      const bundle = await exportBundle();
      await cleanup();

      // The target already has this run, with its own marker 1 under a different id.
      await seedSutAndRun(targetOrg);
      await dataSource.query(
        `INSERT INTO test_run_comments (id, test_run_id, card_key, body, author_id, author_name, marker_seq, marker_time, organization_id)
         VALUES ($1,$2,'graphs','target marker','user-t','User T',1,now(),$3)`,
        [c.root, c.run, targetOrg],
      );

      const summary = await importService.import(bundle, targetOrg);
      expect(summary.rowCounts['test_run_comments']).toBe(0);
      expect(summary.skippedCounts['test_run_comments']).toBe(1);
      expect(summary.droppedCounts['test_run_comments']).toBe(1);
      const ids = (await dataSource.query(`SELECT id FROM test_run_comments WHERE test_run_id = $1`, [c.run]))
        .map((r: { id: string }) => r.id);
      expect(ids).toEqual([c.root]);
    });

    // Stories (migration 1830) travel with the comments their steps reference, ids kept.
    const story = { pub: '13131313-0000-0000-0000-000000000021', draft: '13131313-0000-0000-0000-000000000022' };
    const insertStory = (id: string, status: 'draft' | 'published', steps: [string, number, string | null][]): Promise<unknown> =>
      dataSource
        .query(
          `INSERT INTO test_run_stories (id, test_run_id, title, summary, status, author_id, author_name, published_at, organization_id, team_id)
           VALUES ($1,$2,$3,'conclusion',$4,'user-a','User A',$5,$6,$7)`,
          [id, c.run, `story ${status}`, status, status === 'published' ? '2026-11-01T12:00:00Z' : null, srcOrg, c.team],
        )
        .then(() =>
          Promise.all(
            steps.map(([comment, position, note]) =>
              dataSource.query(
                `INSERT INTO test_run_story_steps (story_id, comment_id, position, note, organization_id) VALUES ($1,$2,$3,$4,$5)`,
                [id, comment, position, note, srcOrg],
              ),
            ),
          ),
        );

    it('round-trips stories and their steps, ids and order kept, a deleted step comment included', async () => {
      await seedSutAndRun(srcOrg);
      await insertComment(c.root, { body: 'root cause', createdAt: '2026-11-01T10:10:00Z' });
      await insertComment(c.marker, { markerSeq: 1, deleted: true, createdAt: '2026-11-01T10:00:00Z' });
      await insertStory(story.pub, 'published', [[c.marker, 1, 'first the spike'], [c.root, 2, null]]);
      await insertStory(story.draft, 'draft', [[c.root, 1, null]]);

      const bundle = await exportBundle();
      await cleanup();
      const summary = await importService.import(bundle, targetOrg);
      expect(summary.rowCounts['test_run_stories']).toBe(2);
      expect(summary.rowCounts['test_run_story_steps']).toBe(3);
      expect(summary.droppedCounts['test_run_story_steps']).toBeUndefined();

      const stories: Array<Record<string, any>> = await dataSource.query(
        `SELECT id, status, author_id, author_kind, organization_id, team_id, published_at FROM test_run_stories WHERE test_run_id = $1 ORDER BY id`,
        [c.run],
      );
      expect(stories.map((r) => [r.id, r.status, r.author_id, r.author_kind, r.organization_id, r.team_id])).toEqual([
        [story.pub, 'published', 'user-a', 'user', targetOrg, null],
        [story.draft, 'draft', 'user-a', 'user', targetOrg, null],
      ]);
      expect(stories[0]!.published_at).not.toBeNull();
      const steps: Array<Record<string, any>> = await dataSource.query(
        `SELECT story_id, comment_id, position, note, organization_id FROM test_run_story_steps WHERE story_id = ANY($1) ORDER BY story_id, position`,
        [[story.pub, story.draft]],
      );
      expect(steps.map((r) => [r.story_id, r.comment_id, r.position, r.note, r.organization_id])).toEqual([
        [story.pub, c.marker, 1, 'first the spike', targetOrg],
        [story.pub, c.root, 2, null, targetOrg],
        [story.draft, c.root, 1, null, targetOrg],
      ]);

      const replay = await importService.import(bundle, targetOrg);
      expect(replay.rowCounts['test_run_stories']).toBe(0);
      expect(replay.skippedCounts['test_run_story_steps']).toBe(3);
    });

    it('stamps every imported story announced, so the target never posts an old analysis', async () => {
      await seedSutAndRun(srcOrg);
      await insertComment(c.root, { body: 'root cause', createdAt: '2026-11-01T10:10:00Z' });
      // Published but not yet announced in the source: notified_at NULL in the bundle.
      await insertStory(story.pub, 'published', [[c.root, 1, null]]);
      await insertStory(story.draft, 'draft', [[c.root, 1, null]]);
      const raw = gunzipSync(await exportBundle()).toString('utf8').split('\n');
      // And a bundle from before migration 1832 carries no notified_at at all.
      const legacy = raw.map((line) => {
        if (!line.includes(story.pub) || !line.includes('"title"')) return line;
        const row = JSON.parse(line);
        expect(row.notified_at).toBeNull();
        delete row.notified_at;
        return JSON.stringify(row);
      });
      await cleanup();

      const before = new Date();
      await importService.import(gzipSync(Buffer.from(legacy.join('\n'))), targetOrg);
      const rows: Array<{ id: string; notified_at: Date | null }> = await dataSource.query(
        `SELECT id, notified_at FROM test_run_stories WHERE test_run_id = $1`,
        [c.run],
      );
      expect(rows).toHaveLength(2);
      for (const r of rows) {
        expect(r.notified_at).not.toBeNull();
        expect(new Date(r.notified_at!).getTime()).toBeGreaterThanOrEqual(before.getTime() - 1000);
      }
    });

    it('drops a step whose comment lost its marker number to a comment already here, instead of aborting', async () => {
      await seedSutAndRun(srcOrg);
      await insertComment(c.marker, { markerSeq: 1, body: 'source marker', createdAt: '2026-11-01T10:00:00Z' });
      await insertComment(c.reply, { body: 'plain root', createdAt: '2026-11-01T10:01:00Z' });
      await insertStory(story.pub, 'published', [[c.marker, 1, null], [c.reply, 2, null]]);
      const bundle = await exportBundle();
      await cleanup();

      await seedSutAndRun(targetOrg);
      await dataSource.query(
        `INSERT INTO test_run_comments (id, test_run_id, card_key, body, author_id, author_name, marker_seq, marker_time, organization_id)
         VALUES ($1,$2,'graphs','target marker','user-t','User T',1,now(),$3)`,
        [c.root, c.run, targetOrg],
      );
      const summary = await importService.import(bundle, targetOrg);
      expect(summary.rowCounts['test_run_stories']).toBe(1);
      expect(summary.rowCounts['test_run_story_steps']).toBe(1);
      expect(summary.droppedCounts['test_run_story_steps']).toBe(1);
      const kept = await dataSource.query(`SELECT comment_id FROM test_run_story_steps WHERE story_id = $1`, [story.pub]);
      expect(kept).toEqual([{ comment_id: c.reply }]);
    });

    it('still imports a bundle exported before comments travelled', async () => {
      await seedSutAndRun(srcOrg);
      const current = gunzipSync(await exportBundle()).toString('utf8').split('\n');
      // Strip the test_run_comments section (its header and any rows up to the next header),
      // which is what an export from before this version looks like.
      const legacy: string[] = [];
      let inComments = false;
      for (const line of current) {
        if (line.startsWith('{"__table__"')) inComments = line === JSON.stringify({ __table__: 'test_run_comments' });
        if (inComments) continue;
        if (line.startsWith('{"__summary__"')) {
          const summaryLine = JSON.parse(line);
          delete summaryLine.__summary__.counts.test_run_comments;
          legacy.push(JSON.stringify(summaryLine));
        } else {
          legacy.push(line);
        }
      }
      expect(legacy.join('\n')).not.toContain('test_run_comments');
      await cleanup();

      const summary = await importService.import(gzipSync(Buffer.from(legacy.join('\n'))), targetOrg);
      expect(summary.rowCounts['test_runs']).toBe(1);
      expect(summary.rowCounts['test_run_comments']).toBeUndefined();
      const comments = await dataSource.query(`SELECT 1 FROM test_run_comments WHERE test_run_id = $1`, [c.run]);
      expect(comments).toHaveLength(0);
    });
  });

  it('rejects a bundle that targets a table outside the allowlist (SQL trust boundary)', async () => {
    const evilSutId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    const lines = [
      JSON.stringify({ __manifest__: { schemaVersion: 1, sourceSutId: evilSutId, sutName: 'evil' } }),
      JSON.stringify({ __table__: 'api_keys' }),
      JSON.stringify({ id: 'x', some: 'row' }),
    ];
    const evilBuffer = gzipSync(Buffer.from(lines.join('\n') + '\n'));

    await expect(importService.import(evilBuffer, targetOrg)).rejects.toThrow(/unknown table/i);
  });
});
