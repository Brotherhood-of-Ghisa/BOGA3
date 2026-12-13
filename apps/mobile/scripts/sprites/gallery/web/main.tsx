import { createRoot } from 'react-dom/client';

import { GalleryApp } from './app';

createRoot(document.getElementById('gallery') as Element).render(<GalleryApp />);
