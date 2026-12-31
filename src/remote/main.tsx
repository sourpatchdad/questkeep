import '@fontsource-variable/atkinson-hyperlegible-next/index.css';
import '@fontsource/grenze/600.css';
import '@fontsource-variable/pixelify-sans/index.css';
import '../ui/styles/app.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ServerApp } from './ServerApp.tsx';

createRoot(document.getElementById('root')!).render(<StrictMode><ServerApp /></StrictMode>);
