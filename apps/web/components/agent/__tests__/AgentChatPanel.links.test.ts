import { linkTargetFor } from '../AgentChatPanel';

jest.mock('@ai-sdk/react', () => ({ useChat: jest.fn() }));
jest.mock('ai', () => ({ DefaultChatTransport: jest.fn() }));
jest.mock('react-markdown', () => () => null);
jest.mock('remark-gfm', () => () => null);
jest.mock('@/components/ResponsivePlot', () => () => null);

const ORIGIN = 'https://perfana.example.com';

describe('linkTargetFor', () => {
  it('keeps a link to this Perfana in the same tab', () => {
    expect(linkTargetFor(`${ORIGIN}/test-runs/abc/comparisons?preset=1`, ORIGIN)).toBeUndefined();
    expect(linkTargetFor('/test-runs/abc', ORIGIN)).toBeUndefined();
  });

  it('opens an external link in a new tab', () => {
    expect(linkTargetFor('https://grafana.example.com/d/xyz', ORIGIN)).toBe('_blank');
  });

  it('does not treat a same-looking host on another origin as this app', () => {
    expect(linkTargetFor('https://perfana.example.com.evil.test/x', ORIGIN)).toBe('_blank');
    expect(linkTargetFor('http://perfana.example.com/x', ORIGIN)).toBe('_blank');
  });

  it('opens a missing or unparseable link in a new tab', () => {
    expect(linkTargetFor(undefined, ORIGIN)).toBe('_blank');
    expect(linkTargetFor('http://[bad', ORIGIN)).toBe('_blank');
  });
});
