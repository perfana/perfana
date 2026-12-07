// Value: protects=Test Connection is offered while editing a Pyroscope or Tracing instance (it used to be add-only), the
// Pyroscope dialog has the login fields and says a blank password keeps the stored one, and the Tempo Backend API URL
// help no longer promises a fallback the server does not have; fails_when=the `!isEdit` guard returns or the fields go;
// seam=real react-hook-form; no_claim=the API's test result
import React from 'react';
import { render, screen } from '@testing-library/react';
import { useForm } from 'react-hook-form';
import { PyroscopeFormDialog } from './PyroscopeDialogs';
import { TracingFormDialog } from './TracingDialogs';
import type { CreatePyroscopeInstanceFormData, CreateTracingInstanceFormData } from '@/lib/validations';

function Pyro({ isEdit, hasStoredPassword }: { isEdit: boolean; hasStoredPassword?: boolean }) {
  const form = useForm<CreatePyroscopeInstanceFormData>({
    defaultValues: { label: 'P', pyroscopeUrl: 'https://p', backendUrl: '', pyroscopeStandAlone: false, useProxy: false, username: 'svc', password: '' },
  });
  return (
    <PyroscopeFormDialog open isEdit={isEdit} form={form} testingConnection={false} proxyConfigured={false}
      hasStoredPassword={hasStoredPassword} onClose={jest.fn()} onSubmit={jest.fn()} onTestConnection={jest.fn()} />
  );
}

function Tracing({ isEdit }: { isEdit: boolean }) {
  const form = useForm<CreateTracingInstanceFormData>({
    defaultValues: { label: 'T', tracingUrl: 'https://t', tracingApiUrl: '', tracingUi: 'tempo', tracingIframeAllowed: false, useProxy: false },
  });
  return (
    <TracingFormDialog open isEdit={isEdit} form={form} testingConnection={false} proxyConfigured={false}
      onClose={jest.fn()} onSubmit={jest.fn()} onTestConnection={jest.fn()} />
  );
}

describe('Test Connection on edit', () => {
  it.each([false, true])('Pyroscope dialog offers it (edit=%s)', (isEdit) => {
    render(<Pyro isEdit={isEdit} />);
    expect(screen.getByRole('button', { name: 'Test Connection' })).toBeInTheDocument();
  });

  it.each([false, true])('Tracing dialog offers it (edit=%s)', (isEdit) => {
    render(<Tracing isEdit={isEdit} />);
    expect(screen.getByRole('button', { name: 'Test Connection' })).toBeInTheDocument();
  });

  it('Pyroscope edit shows the login fields and keeps a stored password when left blank', () => {
    render(<Pyro isEdit hasStoredPassword />);
    expect(screen.getByLabelText('Username')).toHaveValue('svc');
    expect(screen.getByLabelText('Password')).toHaveValue('');
    expect(screen.getByLabelText('Password')).toHaveAttribute('placeholder', 'Leave blank to keep the stored password');
  });

  it('the Tempo Backend API URL help does not promise a fallback', () => {
    render(<Tracing isEdit={false} />);
    expect(screen.queryByText(/Leave empty to use the same URL/)).not.toBeInTheDocument();
    expect(screen.getByText(/Needed for Traces Diff/)).toBeInTheDocument();
  });
});
