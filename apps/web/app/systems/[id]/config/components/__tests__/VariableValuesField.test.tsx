import { render, screen, fireEvent } from '@testing-library/react';
import VariableValuesField from '../VariableValuesField';

describe('VariableValuesField', () => {
  it('commits typed text when the field loses focus, without Enter', () => {
    const onChange = jest.fn();
    render(<VariableValuesField name="host" value={['a']} onChange={onChange} options={[]} />);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: '  web-01 ' } });
    fireEvent.blur(input);
    expect(onChange).toHaveBeenCalledWith(['a', 'web-01']);
  });

  it('does not add blank or duplicate text on blur', () => {
    const onChange = jest.fn();
    render(<VariableValuesField name="host" value={['a']} onChange={onChange} options={[]} />);
    const input = screen.getByRole('combobox');
    fireEvent.blur(input);
    fireEvent.change(input, { target: { value: 'a' } });
    fireEvent.blur(input);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('says why Grafana returned no values', () => {
    render(
      <VariableValuesField
        name="host"
        value={[]}
        onChange={jest.fn()}
        options={[]}
        fetchError="Grafana could not be reached"
      />,
    );
    expect(screen.getByText(/Could not load values from Grafana: Grafana could not be reached/)).toBeInTheDocument();
  });

  it('distinguishes an empty answer from a failure', () => {
    render(<VariableValuesField name="host" value={[]} onChange={jest.fn()} options={[]} />);
    expect(screen.getByText(/Grafana returned no values for this variable/)).toBeInTheDocument();
  });
});

describe('VariableValuesField — several values', () => {
  it('says only the first value is used when more than one is chosen', () => {
    render(<VariableValuesField name="service" value={['api', 'web', 'db']} onChange={jest.fn()} options={[]} />);
    expect(
      screen.getByText(/Only the first value \(api\) is used when collecting metrics; the other 2 are ignored/),
    ).toBeInTheDocument();
  });

  it('says nothing about it for a single value', () => {
    render(<VariableValuesField name="service" value={['api']} onChange={jest.fn()} options={[]} />);
    expect(screen.queryByText(/Only the first value/)).not.toBeInTheDocument();
  });
});
