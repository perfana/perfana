'use client';

import { createContext, useContext } from 'react';
import type { ReportLanguage } from '@perfana/shared/types';

/**
 * The language picked in the generate dialog, so section previews render in the language the
 * report will be generated in. Undefined = the organization's default (resolved by the API).
 * A context rather than a prop: the previews sit several config forms below the dialog.
 */
export const ReportLanguageContext = createContext<ReportLanguage | undefined>(undefined);

export const useReportLanguage = (): ReportLanguage | undefined => useContext(ReportLanguageContext);
