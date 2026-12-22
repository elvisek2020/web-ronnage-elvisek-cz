/**
 * Page entry (index.html). M6.2 (docs/milestones/M6.2.md §11.10): `?debug=photo` boots the photo
 * mode (the world scene of the start zone without login or server, for the screenshot polish loop,
 * dev and production builds); everything else loads the game (`main.ts`, the client entrypoint as
 * before M6.2). Kept separate so main.ts itself stays unchanged for the parallel milestones.
 */
import { photoModeRequested } from './render/photo/photo-flag';

if (photoModeRequested(window.location.search)) void import('./render/photo/photo-boot');
else void import('./main');
