import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import CreateRequestPage from '../CreateRequestPage';

const open = (path = '/request/new') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <CreateRequestPage />
    </MemoryRouter>
  );
const pressed = () => screen.queryAllByRole('button', { pressed: true });
const next = () => fireEvent.click(screen.getByRole('button', { name: /Continue/ }));

const ageBox = () => screen.getByLabelText('Patient’s age');
const typeAge = (value: string) => fireEvent.change(ageBox(), { target: { value } });
const pickSex = (sex: string) => fireEvent.click(screen.getByRole('radio', { name: sex }));
const onHospitalStep = () => screen.queryByRole('button', { name: /Hospitals near me/ }) !== null;

describe('Request form, blood group', () => {
  it('starts with none chosen and will not go on without one', () => {
    open();
    expect(pressed()).toHaveLength(0);
    next();
    expect(screen.getByRole('alert')).toHaveTextContent('Pick the patient’s blood group.');
    expect(screen.queryByText('Hospitals near me')).not.toBeInTheDocument();
  });

  it('goes on once a group is picked', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'B+' }));
    typeAge('35');
    pickSex('male');
    next();
    expect(screen.getByRole('button', { name: /Hospitals near me/ })).toBeInTheDocument();
  });

  it('keeps a group that came with the link, and ignores one that is not a group', () => {
    open('/request/new?bloodGroup=O-');
    expect(pressed().map((b) => b.textContent)).toEqual(['O-']);
  });

  it('treats a nonsense group in the link as none', () => {
    open('/request/new?bloodGroup=Z');
    expect(pressed()).toHaveLength(0);
  });
});

describe('Request form, age and sex', () => {
  const ready = () => {
    open('/request/new?bloodGroup=B%2B');
  };

  it('starts with both empty', () => {
    ready();
    expect(ageBox()).toHaveValue(null);
    for (const sex of ['male', 'female', 'other']) {
      expect(screen.getByRole('radio', { name: sex })).not.toBeChecked();
    }
  });

  it('will not go on without an age', () => {
    ready();
    pickSex('female');
    next();
    expect(screen.getByRole('alert')).toHaveTextContent('Enter the patient’s age.');
    expect(onHospitalStep()).toBe(false);
  });

  it('will not go on without a sex', () => {
    ready();
    typeAge('42');
    next();
    expect(screen.getByRole('alert')).toHaveTextContent('Pick the patient’s sex.');
    expect(onHospitalStep()).toBe(false);
  });

  it('refuses an age over 120', () => {
    ready();
    typeAge('121');
    pickSex('other');
    next();
    expect(screen.getByRole('alert')).toHaveTextContent('Enter the patient’s age.');
  });

  it('lets the age box be cleared again', () => {
    ready();
    typeAge('4');
    typeAge('');
    expect(ageBox()).toHaveValue(null);
  });

  it('accepts a newborn, aged 0', () => {
    ready();
    typeAge('0');
    pickSex('female');
    next();
    expect(onHospitalStep()).toBe(true);
  });
});
