import { createExpressApp } from '../src/server/app.ts';

const app = createExpressApp({ disableAdminPortal: true });

export default app;
