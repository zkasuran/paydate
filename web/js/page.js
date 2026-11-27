import { mountShell } from './ui.js';
mountShell(location.pathname.replace(/\/$/, '') || '/');
