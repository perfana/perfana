// Value: protects=adding a comment to an investigation is one server-side append (no read-then-PUT
// that drops a concurrent writer's step), and the editor's writes carry expectedUpdatedAt;
// fails_when=addCommentToStory goes back to fetchStory + replaceStorySteps, or the version is not
// sent; seam=authenticatedFetch mocked; no_claim=the API's row lock (stories.service.agent.spec.ts).
import { addCommentToStory, isStoryConflict, replaceStorySteps, updateStory } from '@/lib/test-run-stories';
import { authenticatedFetch } from '@/lib/api';

jest.mock('@/lib/api', () => ({ authenticatedFetch: jest.fn() }));
const fetchMock = authenticatedFetch as jest.MockedFunction<typeof authenticatedFetch>;
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;

beforeEach(() => fetchMock.mockReset());

describe('test-run-stories client', () => {
  it('appends with one POST and reports whether the comment was added', async () => {
    fetchMock.mockResolvedValue(ok({ id: 's1', steps: [], added: true }));
    const res = await addCommentToStory('s1', 'c42');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/stories/s1/steps');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ commentId: 'c42' });
    expect(res).toEqual({ story: { id: 's1', steps: [] }, added: true });
  });

  it('sends expectedUpdatedAt with a step replace and a PATCH only when given', async () => {
    fetchMock.mockResolvedValue(ok({ id: 's1' }));
    await replaceStorySteps('s1', [{ commentId: 'a' }], '2026-11-20T12:00:00.000Z');
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ steps: [{ commentId: 'a' }], expectedUpdatedAt: '2026-11-20T12:00:00.000Z' });
    await updateStory('s1', { title: 't' }, '2026-11-20T12:00:00.000Z');
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({ title: 't', expectedUpdatedAt: '2026-11-20T12:00:00.000Z' });
    await updateStory('s1', { title: 't' });
    expect(JSON.parse(String(fetchMock.mock.calls[2][1]?.body))).toEqual({ title: 't' });
  });

  it('recognises a 409 as a conflict', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 409, json: async () => ({ message: 'changed' }) } as Response);
    const err = await updateStory('s1', { title: 't' }, 'x').catch((e: unknown) => e);
    expect(isStoryConflict(err)).toBe(true);
    expect(isStoryConflict(new Error('x'))).toBe(false);
  });
});
