import { prepareAdmin } from '../prepare-admin.mjs';

await prepareAdmin(import.meta.url, 'trial.js', process.argv[2]);
