import html from '../admin/index.html';
import svg from '../admin/favicon.svg';
import { createWorker } from './router.js';

export default createWorker({ html, svg });
