import { decorateSectionEdits } from '@/components/reports/HtmlReportViewerModal';

function reportDocument(markers: number[]): Document {
  const doc = document.implementation.createHTMLDocument('report');
  for (const index of markers) {
    const marker = doc.createElement('div');
    marker.className = 'report-section-edit-marker';
    marker.dataset.sectionIndex = String(index);
    doc.body.appendChild(marker);
  }
  return doc;
}

describe('decorateSectionEdits', () => {
  it('adds one edit button to each section marker, carrying its index', () => {
    const doc = reportDocument([0, 2]);

    decorateSectionEdits(doc, () => {});

    const buttons = doc.querySelectorAll<HTMLButtonElement>('.report-section-edit-button');
    expect([...buttons].map((b) => b.dataset.sectionIndex)).toEqual(['0', '2']);
    expect(buttons[0]!.getAttribute('aria-label')).toBe('Edit this section');
  });

  it('calls back with the clicked section index', () => {
    const doc = reportDocument([0, 2]);
    const onEdit = jest.fn();
    decorateSectionEdits(doc, onEdit);

    doc.querySelectorAll<HTMLButtonElement>('.report-section-edit-button')[1]!.click();

    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onEdit).toHaveBeenCalledWith(2);
  });

  it('decorates a document once, so a second call does not double the icons or the handler', () => {
    const doc = reportDocument([1]);
    const onEdit = jest.fn();

    decorateSectionEdits(doc, onEdit);
    decorateSectionEdits(doc, onEdit);
    doc.querySelector<HTMLButtonElement>('.report-section-edit-button')!.click();

    expect(doc.querySelectorAll('.report-section-edit-button')).toHaveLength(1);
    expect(onEdit).toHaveBeenCalledTimes(1);
  });

  it('ignores a marker whose index is not a whole number', () => {
    const doc = reportDocument([]);
    const marker = doc.createElement('div');
    marker.dataset.sectionIndex = 'x';
    doc.body.appendChild(marker);

    decorateSectionEdits(doc, () => {});

    expect(doc.querySelectorAll('.report-section-edit-button')).toHaveLength(0);
  });
});
