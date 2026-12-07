/**
 * The upload zone refuses a text AWR report with the same message as the API, and draws its
 * drop area from theme tokens so it is not a light-grey slab in dark mode.
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import AwrUploadZone from '../AwrUploadZone';
import {
  validateAwrFile,
  validateAwrUrl,
  AWR_HTML_ONLY_MESSAGE,
} from '../hooks/useUploadAwrReport';

jest.mock('../hooks/useUploadAwrReport', () => {
  const actual = jest.requireActual('../hooks/useUploadAwrReport');
  return {
    ...actual,
    useUploadAwrReport: jest.fn(() => ({
      uploadFile: jest.fn(),
      uploadByUrl: jest.fn(),
      isUploading: false,
      isUploadingByUrl: false,
      isAnyUploading: false,
      uploadError: null,
      uploadByUrlError: null,
      reset: jest.fn(),
      resetUrlMutation: jest.fn(),
    })),
  };
});

const file = (name: string, type: string) => new File(['x'], name, { type });

describe('validateAwrFile', () => {
  it.each([
    ['awrrpt.txt', 'text/plain'],
    ['awrrpt.TEXT', ''],
  ])('refuses %s with the HTML-only message', (name, type) => {
    expect(validateAwrFile(file(name, type))).toEqual({ valid: false, error: AWR_HTML_ONLY_MESSAGE });
  });

  it('accepts an HTML report', () => {
    expect(validateAwrFile(file('awrrpt.html', 'text/html'))).toEqual({ valid: true });
  });
});

describe('validateAwrUrl', () => {
  it('refuses a .txt URL, query string or not', () => {
    expect(validateAwrUrl('https://x.example/awrrpt.txt?sig=1')).toEqual({
      valid: false,
      error: AWR_HTML_ONLY_MESSAGE,
    });
  });

  it('accepts an HTML URL', () => {
    expect(validateAwrUrl('https://x.example/awrrpt.html')).toEqual({ valid: true });
  });
});

describe('AwrUploadZone', () => {
  it('says text reports are not supported', () => {
    render(<AwrUploadZone testRunId="run-1" />);
    expect(screen.getByText(/text reports are not supported/)).toBeInTheDocument();
  });

  it('accepts only HTML in the file picker', () => {
    render(<AwrUploadZone testRunId="run-1" />);
    const input = screen.getByLabelText('Upload AWR report file') as HTMLInputElement;
    expect(input.accept).not.toMatch(/txt|text\/plain/);
  });

  it('paints the drop area from the dark theme, not a fixed light grey', () => {
    const dark = createTheme({ palette: { mode: 'dark' } });
    render(
      <ThemeProvider theme={dark}>
        <AwrUploadZone testRunId="run-1" />
      </ThemeProvider>
    );
    const zone = screen.getByRole('button', {
      name: 'Upload AWR report. Drag and drop or click to browse',
    });
    const style = window.getComputedStyle(zone);
    // #fafafa is rgb(250, 250, 250); the dark action.hover token is rgba(255, 255, 255, 0.08)
    expect(style.backgroundColor).not.toBe('rgb(250, 250, 250)');
    expect(style.backgroundColor).toBe('rgba(255, 255, 255, 0.08)');
  });
});
