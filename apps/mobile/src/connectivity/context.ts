import { createContext } from 'react';

import type { ConnectionDiagnostics } from './diagnostics';

export const ConnectionDiagnosticsContext = createContext<ConnectionDiagnostics | null>(null);

/** A mounted pager panel can preload data before its reads are visible. */
export const ConnectionReadVisibleContext = createContext(true);
