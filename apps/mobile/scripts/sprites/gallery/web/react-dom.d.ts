// The one `react-dom` entry the gallery uses; the app has no DOM types for it.
declare module 'react-dom/client' {
  export function createRoot(container: Element): { render(children: import('react').ReactNode): void };
}
