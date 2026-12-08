import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateSplunkConfigDto } from './splunk.dto';

// Value: protects=serviceField and levelField reach SPL only as identifiers; fails_when=the Matches decorator is removed or loosened; why_new=new fields; seam=none; no_claim=the field's SPL quoting
const base = { label: 'prod', host: 'https://splunk.example.com:8089', apiToken: 't' };

async function failingProperties(extra: Record<string, unknown>): Promise<string[]> {
  const errors = await validate(plainToInstance(CreateSplunkConfigDto, { ...base, ...extra }));
  return errors.map((e) => e.property);
}

describe('CreateSplunkConfigDto field names', () => {
  it.each([
    ['serviceField', 'service with space'],
    ['serviceField', '1abc'],
    ['serviceField', 'app"; drop'],
    ['serviceField', ''],
    ['levelField', 'log_level | delete'],
    ['levelField', '$x'],
    ['levelField', 'a'.repeat(101)],
  ])('refuses %s = %p', async (field, value) => {
    await expect(failingProperties({ [field]: value })).resolves.toContain(field);
  });

  it.each([
    ['service'],
    ['kubernetes.pod_name'],
    ['_source_type'],
  ])('accepts the field name %p', async (value) => {
    await expect(failingProperties({ serviceField: value, levelField: value })).resolves.toEqual([]);
  });

  it('accepts both fields absent, so the defaults apply', async () => {
    await expect(failingProperties({})).resolves.toEqual([]);
  });
});
