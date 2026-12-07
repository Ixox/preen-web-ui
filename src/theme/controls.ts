import { css } from 'styled-components';
import type { Theme } from './theme';

/** Single corner radius for every control in the app. */
export const CONTROL_RADIUS = 6;

/** Standard control height, so rows line up across screens. */
export const CONTROL_HEIGHT = 30;

/**
 * The one neutral control style: used by the hamburger menu, the console and
 * the modal footers. Keep new buttons on this instead of copying the colours.
 */
export const controlButton = css`
  box-sizing: border-box;
  height: ${CONTROL_HEIGHT}px;
  padding: 0 12px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font: inherit;
  font-size: 0.85rem;
  font-weight: 500;
  line-height: 1;
  color: ${(p: { theme: Theme }) => p.theme.colors.text};
  background: ${(p: { theme: Theme }) => p.theme.colors.button};
  border: 1px solid ${(p: { theme: Theme }) => p.theme.colors.controlBorder};
  border-radius: ${CONTROL_RADIUS}px;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s;

  &:hover:not(:disabled) {
    background: ${(p: { theme: Theme }) => p.theme.colors.buttonHover};
    border-color: ${(p: { theme: Theme }) => p.theme.colors.borderHover};
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
`;
