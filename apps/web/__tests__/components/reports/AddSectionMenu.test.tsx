/**
 * Unit tests for AddSectionMenu, the "Add section" dropdown in the report builder.
 *
 * The dialog's own tests cover adding a section from the outside; these cover what only the menu
 * owns: the search, its empty result, a reset after each add, keyboard input inside the search
 * field, and the control going inert at the section cap.
 */

import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { AddSectionMenu } from '@/components/reports/report-generation/AddSectionMenu';
import { REPORT_SECTION_TYPES } from '@/lib/api/reports';

const renderMenu = (props: Partial<React.ComponentProps<typeof AddSectionMenu>> = {}) => {
  const onAdd = jest.fn();
  render(<AddSectionMenu onAdd={onAdd} {...props} />);
  return { onAdd };
};

const openMenu = () => fireEvent.click(screen.getByRole('button', { name: 'Add section' }));
const menu = () => screen.getByRole('menu');

describe('AddSectionMenu', () => {
  it('lists every section type once it is opened', () => {
    renderMenu();
    openMenu();

    expect(within(menu()).getAllByRole('menuitem')).toHaveLength(REPORT_SECTION_TYPES.length);
    expect(within(menu()).getByText('SLO Summary')).toBeInTheDocument();
    expect(within(menu()).getByText('AWR Analysis')).toBeInTheDocument();
  });


  it('says so when nothing matches, rather than showing an empty menu', () => {
    renderMenu();
    openMenu();

    fireEvent.change(screen.getByPlaceholderText('Search sections'), { target: { value: 'zzzz' } });

    expect(within(menu()).getByText('No section matches "zzzz"')).toBeInTheDocument();
    expect(within(menu()).queryByText('SLO Summary')).not.toBeInTheDocument();
  });

  it('matches on the description, not only the label', () => {
    // "Oracle" appears nowhere in a label; someone looking for the AWR section is likelier to
    // remember what it is than what it is called.
    renderMenu();
    openMenu();

    fireEvent.change(screen.getByPlaceholderText('Search sections'), { target: { value: 'oracle' } });

    expect(within(menu()).getByText('AWR Analysis')).toBeInTheDocument();
    expect(within(menu()).queryByText('SLO Summary')).not.toBeInTheDocument();
  });

  it('ignores case and surrounding whitespace', () => {
    renderMenu();
    openMenu();

    fireEvent.change(screen.getByPlaceholderText('Search sections'), { target: { value: '  APDEX  ' } });

    expect(within(menu()).getByText('Apdex Scores')).toBeInTheDocument();
  });

  it('lists every type again once the search is cleared', () => {
    renderMenu();
    openMenu();
    const search = screen.getByPlaceholderText('Search sections');

    fireEvent.change(search, { target: { value: 'apdex' } });
    fireEvent.change(search, { target: { value: '' } });

    expect(within(menu()).getByText('SLO Summary')).toBeInTheDocument();
    expect(within(menu()).getByText('AWR Analysis')).toBeInTheDocument();
  });

  it('adds the picked type, closes, and leaves the next search empty', () => {
    // A stale filter would greet the next add with a menu already narrowed to something else.
    const { onAdd } = renderMenu();
    openMenu();
    fireEvent.change(screen.getByPlaceholderText('Search sections'), { target: { value: 'apdex' } });

    fireEvent.click(within(menu()).getByText('Apdex Scores'));

    expect(onAdd).toHaveBeenCalledWith('apdex');
    expect(onAdd).toHaveBeenCalledTimes(1);
    openMenu();
    expect(screen.getByPlaceholderText('Search sections')).toHaveValue('');
    expect(within(menu()).getByText('SLO Summary')).toBeInTheDocument();
  });

  it('keeps typing inside the search field instead of jumping to a menu item', () => {
    // A Menu treats keystrokes as type-ahead over its items, which moves focus to whichever one
    // starts with that letter and makes the field impossible to use. The field stops the event
    // before it reaches any ancestor — including the MenuList that would act on it.
    const keyDown = jest.fn();
    render(
      <div onKeyDown={keyDown}>
        <AddSectionMenu onAdd={jest.fn()} />
      </div>,
    );
    openMenu();

    fireEvent.keyDown(screen.getByPlaceholderText('Search sections'), { key: 'a' });

    expect(keyDown).not.toHaveBeenCalled();
  });

  it('is disabled and adds nothing at the section cap', () => {
    const { onAdd } = renderMenu({ disabled: true });

    expect(screen.getByRole('button', { name: 'Add section' })).toBeDisabled();
    expect(onAdd).not.toHaveBeenCalled();
  });
});
