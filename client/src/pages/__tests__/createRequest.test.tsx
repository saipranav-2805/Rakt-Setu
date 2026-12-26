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
