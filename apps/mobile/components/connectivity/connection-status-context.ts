import { createContext } from 'react';

export const OpenConnectionLogContext = createContext<(() => void) | null>(null);
