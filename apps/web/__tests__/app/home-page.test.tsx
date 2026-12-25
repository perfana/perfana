import { fireEvent, render, screen } from '@testing-library/react';
import HomePage from '@/app/page';

let mockAttention: { data?: object; isError: boolean; count: number };
let mockSearch = '';
const mockReplace = jest.fn();
jest.mock('@/hooks/useAttention', () => ({ useAttention: () => mockAttention }));
jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mockReplace }),
  useSearchParams: () => new URLSearchParams(mockSearch),
}));
jest.mock('@/lib/contexts/organization-context', () => ({
  useOrganizationContext: () => ({ currentOrganizationId: 'org1', isReady: true }),
}));
jest.mock('@/hooks/useDashboardData', () => ({ useDashboardData: () => ({ statistics: null }) }));
jest.mock('@/components/dashboard/TimePeriodSelector', () => ({ TimePeriodSelector: () => null }));
jest.mock('@/components/dashboard/AttentionSection', () => ({ AttentionSection: () => <p>attention</p> }));
jest.mock('@/components/dashboard/ReportingSection', () => ({ ReportingSection: () => <p>reporting</p> }));

const news = (count: number) => ({ data: {}, isError: false, count });
const tabs = () => screen.queryAllByRole('tab').map((t) => `${t.textContent}${t.getAttribute('aria-selected') === 'true' ? '*' : ''}`);

beforeEach(() => {
  mockSearch = '';
  mockReplace.mockClear();
});

it("opens on What's new when something is new, and a link can open Reporting", () => {
  mockAttention = news(3);
  const { unmount } = render(<HomePage />);
  expect(tabs()).toEqual(["What's new (3)*", 'Reporting']);
  expect(screen.getByText('attention')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: 'Reporting' }));
  expect(mockReplace).toHaveBeenCalledWith('/?tab=reporting', { scroll: false });
  unmount();

  mockSearch = 'tab=reporting';
  render(<HomePage />);
  expect(tabs()).toEqual(["What's new (3)", 'Reporting*']);
});

it('shows only Reporting when nothing is new, and stays there when something arrives', () => {
  mockAttention = { isError: false, count: 0 };
  const { rerender } = render(<HomePage />);
  expect(tabs()).toEqual([]);

  mockAttention = news(0);
  rerender(<HomePage />);
  expect(tabs()).toEqual(['Reporting*']);

  mockAttention = news(1);
  rerender(<HomePage />);
  expect(tabs()).toEqual(["What's new (1)", 'Reporting*']);
});

it('moves to Reporting when the last item is read, and keeps the error of a failed load in view', () => {
  mockAttention = news(1);
  const { rerender, unmount } = render(<HomePage />);
  mockAttention = news(0);
  rerender(<HomePage />);
  expect(tabs()).toEqual(['Reporting*']);
  unmount();

  mockAttention = { isError: true, count: 0 };
  render(<HomePage />);
  expect(tabs()).toEqual(["What's new*", 'Reporting']);
});
