import { createContext } from 'react';

/** How a frame is shown: the scales side by side, and whether the floor line is drawn. */
export type Display = { scales: readonly number[]; floor: boolean };

export const DisplayContext = createContext<Display>({ scales: [1], floor: false });
